/*
 * The look shared by the Add and Duplicate print queue drawers, on the same
 * scale as the main page: 16 px title, 14 px section headings, 13 px text,
 * 36 px inputs and 32 px buttons.
 */

export const inputClass =
  'w-full h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600 disabled:opacity-60';
export const labelClass = 'block text-[13px] font-semibold text-slate-700 dark:text-slate-300 mb-1';
export const hintClass = 'text-[13px] text-slate-500 dark:text-slate-400 leading-snug';
export const titleClass = 'text-base font-bold text-slate-900 dark:text-white';
export const headingClass = 'text-sm font-semibold text-slate-900 dark:text-white';
export const primaryButtonClass =
  'inline-flex items-center gap-2 h-8 px-3.5 rounded-md text-[13px] font-semibold bg-brand-600 hover:bg-brand-700 text-white transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
export const secondaryButtonClass =
  'inline-flex items-center h-8 px-3 rounded-md text-[13px] font-semibold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
/** The main button of a dialog that deletes something. */
export const dangerButtonClass =
  'inline-flex items-center gap-2 h-8 px-3.5 rounded-md text-[13px] font-semibold bg-rose-700 hover:bg-rose-800 text-white transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
export const linkButtonClass = 'text-[13px] font-semibold text-brand-700 dark:text-brand-400 hover:underline cursor-pointer';
export const drawerPanelClass =
  'fixed inset-y-0 right-0 max-w-2xl w-full bg-white dark:bg-slate-900 shadow-2xl flex flex-col border-l border-slate-200 dark:border-slate-800';
export const drawerHeaderClass =
  'px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0';
export const drawerFooterClass =
  'px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 shrink-0';
export const closeButtonClass =
  'p-2 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer';

/**
 * Spread on text inputs that describe a printer, not a person. Labels such as
 * "Name", "Location" and "Address" otherwise make password managers offer to
 * save the form as an identity. autoComplete covers browsers; the data
 * attributes are the opt-outs 1Password, LastPass, Bitwarden and Dashlane read.
 */
export const noAutofill = {
  autoComplete: 'off',
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
} as const;
