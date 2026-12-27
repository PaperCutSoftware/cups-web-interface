import type {
  Printer,
  Job,
  SystemStatus,
  PrinterOptionsResponse,
  AccessoryReport,
  AccessorySuggestions,
  ArchAuditResult,
  FleetAuditSummary,
  AddPrinterParams,
  ModifyPrinterParams,
  DriverInfo,
  DriverOptionsResponse,
  PPDValidationResult,
  ServerSettings,
  LogsResponse,
  LaunchAgentStatus,
} from '../types/cups';

/** What the logs page asks the server for; see apiClient.getLogs. */
export interface LogsQuery {
  lines?: number;
  level?: string;
  hours?: number;
  search?: string;
  cause?: string;
  printer?: string;
  job?: string;
  /** List rows of repeated entries; lines then counts rows. */
  group?: boolean;
  /** With group: one row for every entry of a kind, wherever it is, not runs of repeats. */
  byKind?: boolean;
  /** Zoom into part of the period, in Unix seconds. */
  from?: number;
  to?: number;
  /** Kinds of lines (LogRow.kind) to leave out of the list and the chart. */
  hide?: string[];
  /** With group: the details of the row with this ID instead of the list. */
  row?: string;
}

const API_BASE = '/api/v1';

// Session token management: reads token from URL query or sessionStorage, then cleans URL
export function getSessionToken(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  const queryToken = params.get('token');
  if (queryToken) {
    sessionStorage.setItem('cups_webui_token', queryToken);
    // Remove token from browser address bar to avoid leaking in history or screen shares
    const cleanUrl = window.location.pathname + (window.location.hash || '');
    window.history.replaceState({}, document.title, cleanUrl);
    return queryToken;
  }
  return sessionStorage.getItem('cups_webui_token') || '';
}

let sessionInitPromise: Promise<string | null> | null = null;

// ensureSession acquires or refreshes the session cookie & token for same-origin browser clients
export async function ensureSession(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  const currentToken = getSessionToken();
  if (currentToken) return currentToken;

  if (sessionInitPromise) return sessionInitPromise;

  sessionInitPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/session`, {
        method: 'POST',
        headers: { 'X-Requested-With': 'CUPS-WebUI' },
        credentials: 'same-origin',
      });
      if (res.ok) {
        const data = await res.json();
        if (data.token) {
          sessionStorage.setItem('cups_webui_token', data.token);
          return data.token;
        }
      }
    } catch {
      // ignore
    } finally {
      sessionInitPromise = null;
    }
    return null;
  })();

  return sessionInitPromise;
}

// Automatically ensure session on load
if (typeof window !== 'undefined') {
  ensureSession();
}

async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  let token = getSessionToken();
  const headers = new Headers(init.headers || {});

  if (token && !headers.has('X-CUPS-WebUI-Token')) {
    headers.set('X-CUPS-WebUI-Token', token);
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'CUPS-WebUI');
  }

  let res = await fetch(input, {
    ...init,
    headers,
    credentials: 'same-origin',
  });

  // If unauthorized on mutating request, attempt to establish/refresh session once and retry
  if (res.status === 401 && !input.includes('/auth/session')) {
    // Drop any stale token (e.g. the service restarted while this tab stayed open)
    // so ensureSession() fetches the current one instead of returning the old one.
    try {
      sessionStorage.removeItem('cups_webui_token');
    } catch {
      // ignore
    }
    const refreshedToken = await ensureSession();
    if (refreshedToken) {
      headers.set('X-CUPS-WebUI-Token', refreshedToken);
      res = await fetch(input, {
        ...init,
        headers,
        credentials: 'same-origin',
      });
    }
  }

  return res;
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let errMessage = `HTTP ${res.status}: ${res.statusText}`;
    try {
      const body = await res.json();
      if (body.error) {
        errMessage = body.error;
      }
    } catch {
      // ignore json parse error
    }
    if (res.status === 401) {
      errMessage = "Session expired. Reload the page and try again.";
    }
    throw new Error(errMessage);
  }
  return res.json();
}

export const api = {
  async getAuthStatus(): Promise<{ authenticated: boolean }> {
    const res = await apiFetch(`${API_BASE}/auth/status`);
    return handleResponse<{ authenticated: boolean }>(res);
  },

  async getSystemStatus(): Promise<SystemStatus> {
    const res = await apiFetch(`${API_BASE}/system/status`);
    return handleResponse<SystemStatus>(res);
  },

  async getPrinters(): Promise<Printer[]> {
    const res = await apiFetch(`${API_BASE}/printers`);
    return handleResponse<Printer[]>(res);
  },

  async getJobs(which: 'active' | 'completed' | 'all' = 'active', printer?: string): Promise<Job[]> {
    const params = new URLSearchParams();
    if (which) params.set('which', which);
    if (printer) params.set('printer', printer);
    const res = await apiFetch(`${API_BASE}/jobs?${params.toString()}`);
    return handleResponse<Job[]>(res);
  },

  async pausePrinter(name: string): Promise<void> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/pause`, {
      method: 'POST',
    });
    return handleResponse<void>(res);
  },

  async resumePrinter(name: string): Promise<void> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/resume`, {
      method: 'POST',
    });
    return handleResponse<void>(res);
  },

  async setDefaultPrinter(name: string): Promise<void> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/default`, {
      method: 'POST',
    });
    return handleResponse<void>(res);
  },

  async cancelJob(id: string): Promise<void> {
    const res = await apiFetch(`${API_BASE}/jobs/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    });
    return handleResponse<void>(res);
  },

  async holdJob(id: string): Promise<void> {
    const res = await apiFetch(`${API_BASE}/jobs/${encodeURIComponent(id)}/hold`, {
      method: 'POST',
    });
    return handleResponse<void>(res);
  },

  async releaseJob(id: string): Promise<void> {
    const res = await apiFetch(`${API_BASE}/jobs/${encodeURIComponent(id)}/release`, {
      method: 'POST',
    });
    return handleResponse<void>(res);
  },

  async restartJob(id: string): Promise<void> {
    const res = await apiFetch(`${API_BASE}/jobs/${encodeURIComponent(id)}/restart`, {
      method: 'POST',
    });
    return handleResponse<void>(res);
  },

  async purgePrinter(name: string): Promise<void> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/purge`, {
      method: 'POST',
    });
    return handleResponse<void>(res);
  },

  async deletePrinter(name: string): Promise<void> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    });
    // 404: CUPS has no queue by that name, usually because it was deleted somewhere else
    // since the list last refreshed. The queue is gone, which is what was asked for.
    if (res.status === 404) return;
    return handleResponse<void>(res);
  },

  async getPrinterOptions(name: string): Promise<PrinterOptionsResponse> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/options`);
    return handleResponse<PrinterOptionsResponse>(res);
  },

  async setPrinterOptions(name: string, options: Record<string, string>): Promise<void> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/options`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ options }),
    });
    if (res.status === 404) throw new Error('CUPS no longer has this queue. It may have been deleted somewhere else.');
    return handleResponse<void>(res);
  },

  async getAccessories(name: string): Promise<AccessoryReport> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/accessories`);
    return handleResponse<AccessoryReport>(res);
  },

  // acknowledgedWarning must be true: the UI showed the "can't be checked" warning.
  async setAccessories(
    name: string,
    values: Record<string, string>,
    acknowledgedWarning: boolean,
  ): Promise<AccessoryReport> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/accessories`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values, acknowledged_warning: acknowledgedWarning }),
    });
    return handleResponse<AccessoryReport>(res);
  },

  async resetAccessories(name: string): Promise<AccessoryReport> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/accessories/reset`, {
      method: 'POST',
    });
    return handleResponse<AccessoryReport>(res);
  },

  async suggestAccessories(name: string): Promise<AccessorySuggestions> {
    // POST: the server contacts the device, so this needs the session token.
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/accessories/suggestions`, {
      method: 'POST',
    });
    return handleResponse<AccessorySuggestions>(res);
  },

  async getPrinterAudit(name: string): Promise<ArchAuditResult> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/audit`);
    return handleResponse<ArchAuditResult>(res);
  },

  async getFleetAudit(): Promise<FleetAuditSummary> {
    const res = await apiFetch(`${API_BASE}/audit/summary`);
    return handleResponse<FleetAuditSummary>(res);
  },

  /** Adds a queue. With `ppdFile`, the queue uses that uploaded driver. */
  async addPrinter(params: AddPrinterParams, ppdFile?: File): Promise<{ status: string; message: string; name: string }> {
    let init: RequestInit;
    if (ppdFile) {
      const formData = new FormData();
      formData.append('params', JSON.stringify(params));
      formData.append('ppd', ppdFile);
      init = { method: 'POST', body: formData };
    } else {
      init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) };
    }
    const res = await apiFetch(`${API_BASE}/printers`, init);
    return handleResponse<{ status: string; message: string; name: string }>(res);
  },

  /**
   * Creates a copy of a queue under a new name. Pass uri or description only
   * to give the copy a different address or description than the original.
   */
  async duplicatePrinter(
    name: string,
    newName: string,
    changes: { uri?: string; description?: string; location?: string; shared?: boolean } = {},
  ): Promise<{ status: string; message: string; name: string; warnings: string[] }> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/duplicate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ new_name: newName, ...changes }),
    });
    return handleResponse<{ status: string; message: string; name: string; warnings: string[] }>(res);
  },

  async modifyPrinter(name: string, params: ModifyPrinterParams): Promise<void> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    return handleResponse<void>(res);
  },

  /** The warning says when the driver changed but a step after it failed. */
  async setPrinterDriver(name: string, driver: string): Promise<{ warning?: string }> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/driver`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ driver }),
    });
    return handleResponse<{ warning?: string }>(res);
  },

  // Swaps a queue to an uploaded .ppd or .ppd.gz. The server keeps the
  // settings the new driver shares, as it does for a driver from the list.
  async setPrinterDriverPPD(name: string, file: File): Promise<{ warning?: string }> {
    const formData = new FormData();
    formData.append('ppd', file);
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/driver`, {
      method: 'PUT',
      body: formData,
    });
    return handleResponse<{ warning?: string }>(res);
  },

  async printTestPage(name: string): Promise<{ status: string; message: string; job_id: string }> {
    const res = await apiFetch(`${API_BASE}/printers/${encodeURIComponent(name)}/test-page`, {
      method: 'POST',
    });
    return handleResponse<{ status: string; message: string; job_id: string }>(res);
  },

  // Checks one driver from the list for Rosetta 2; null when it has no PPD
  // file to check (driverless, or generated by CUPS).
  async getDriverAudit(driver: string): Promise<ArchAuditResult | null> {
    const res = await apiFetch(`${API_BASE}/drivers/audit?driver=${encodeURIComponent(driver)}`);
    return handleResponse<ArchAuditResult | null>(res);
  },

  async getDriverOptions(driver: string): Promise<DriverOptionsResponse> {
    const res = await apiFetch(`${API_BASE}/drivers/options?driver=${encodeURIComponent(driver)}`);
    return handleResponse<DriverOptionsResponse>(res);
  },

  async getDrivers(search?: string): Promise<DriverInfo[]> {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    const res = await apiFetch(`${API_BASE}/drivers?${params.toString()}`);
    return handleResponse<DriverInfo[]>(res);
  },

  async validatePPD(file: File): Promise<PPDValidationResult> {
    const formData = new FormData();
    formData.append('ppd', file);
    const res = await apiFetch(`${API_BASE}/ppds/validate`, {
      method: 'POST',
      body: formData,
    });
    return handleResponse<PPDValidationResult>(res);
  },

  async getServerSettings(): Promise<ServerSettings> {
    const res = await apiFetch(`${API_BASE}/server/settings`);
    return handleResponse<ServerSettings>(res);
  },

  async setServerSettings(settings: ServerSettings): Promise<void> {
    const res = await apiFetch(`${API_BASE}/server/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    return handleResponse<void>(res);
  },

  /**
   * Lists the newest `lines` log entries from the last `hours` that match the
   * level, search text and root-cause code. `printer` and `job` narrow the
   * scope, so the summary counts only that queue or job. The server searches
   * the whole period, not only the entries it returns.
   */
  async getLogs(query: LogsQuery): Promise<LogsResponse> {
    const { lines = 100, level = 'all', hours = 24, search, cause, printer, job, group, byKind, row, from, to, hide } = query;
    const params = new URLSearchParams({ lines: String(lines), level, hours: String(hours) });
    if (search) params.set('q', search);
    if (cause) params.set('cause', cause);
    if (printer) params.set('printer', printer);
    if (job) params.set('job', job);
    if (group) params.set('group', byKind ? 'kind' : '1');
    if (row) params.set('row', row);
    if (from && to) {
      params.set('from', String(Math.floor(from)));
      params.set('to', String(Math.ceil(to)));
    }
    if (hide?.length) params.set('hide', hide.join(','));
    const res = await apiFetch(`${API_BASE}/system/logs?${params}`);
    return handleResponse<LogsResponse>(res);
  },

  async getLaunchAgentStatus(): Promise<LaunchAgentStatus> {
    const res = await apiFetch(`${API_BASE}/system/launchagent`);
    return handleResponse<LaunchAgentStatus>(res);
  },

  /**
   * Turns starting this web interface at login on or off. Nothing is started
   * or stopped now; the change takes effect at the next login.
   */
  async setStartAtLogin(enabled: boolean): Promise<{ status: string; start_at_login: boolean }> {
    const res = await apiFetch(`${API_BASE}/system/launchagent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ start_at_login: enabled }),
    });
    return handleResponse<{ status: string; start_at_login: boolean }>(res);
  },

  subscribeEvents(onEvent: (event: { type: string; action?: string; target?: string }) => void): () => void {
    if (typeof window === 'undefined' || !window.EventSource) {
      return () => {};
    }

    let eventSource: EventSource | null = null;
    try {
      const token = getSessionToken();
      const url = token ? `${API_BASE}/events?token=${encodeURIComponent(token)}` : `${API_BASE}/events`;
      eventSource = new EventSource(url);
      eventSource.onmessage = (e) => {
        try {
          const parsed = JSON.parse(e.data);
          onEvent(parsed);
        } catch {
          // heartbeat or unparseable frame
        }
      };
      eventSource.onerror = () => {
        // EventSource will auto-reconnect
      };
    } catch {
      // Ignore initial setup errors
    }

    return () => {
      if (eventSource) {
        eventSource.close();
      }
    };
  },
};

export const apiClient = api;
