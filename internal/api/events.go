package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"
)

// SSEEvent represents a real-time event sent over Server-Sent Events.
type SSEEvent struct {
	Type   string      `json:"type"`             // "job_update", "printer_update", "ping"
	Action string      `json:"action,omitempty"` // "cancel", "hold", "release", "restart", "pause", "resume", "purge", "default"
	Target string      `json:"target,omitempty"` // printer name or job ID
	Data   interface{} `json:"data,omitempty"`
}

// EventBroadcaster manages active SSE subscriptions and broadcasts updates.
type EventBroadcaster struct {
	mu          sync.RWMutex
	subscribers map[chan SSEEvent]struct{}
}

// NewEventBroadcaster creates an initialized EventBroadcaster.
func NewEventBroadcaster() *EventBroadcaster {
	return &EventBroadcaster{
		subscribers: make(map[chan SSEEvent]struct{}),
	}
}

// Subscribe registers a new subscriber and returns a channel and an unsubscribe closure.
func (b *EventBroadcaster) Subscribe() (chan SSEEvent, func()) {
	ch := make(chan SSEEvent, 16)
	b.mu.Lock()
	b.subscribers[ch] = struct{}{}
	b.mu.Unlock()

	unsubscribe := func() {
		b.mu.Lock()
		defer b.mu.Unlock()
		if _, ok := b.subscribers[ch]; ok {
			delete(b.subscribers, ch)
			close(ch)
		}
	}

	return ch, unsubscribe
}

// Broadcast dispatches an event to all active subscribers. Non-blocking if a channel is full.
func (b *EventBroadcaster) Broadcast(event SSEEvent) {
	b.mu.RLock()
	defer b.mu.RUnlock()

	for ch := range b.subscribers {
		select {
		case ch <- event:
		default:
			// If buffer is full, drop to keep server responsive
		}
	}
}

// sseWriteTimeout bounds each write to an event stream, so a client that
// stops reading can't hold the handler forever.
const sseWriteTimeout = 10 * time.Second

// handleEvents streams real-time updates via Server-Sent Events (SSE).
//
// The server's WriteTimeout covers a whole response, which would cut the
// stream off after 15 seconds and make the browser reconnect over and over
// (ERR_INCOMPLETE_CHUNKED_ENCODING). Each write gets its own deadline instead.
func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming unsupported by server")
		return
	}
	rc := http.NewResponseController(w)
	send := func(frame string) bool {
		// A writer without deadlines (such as httptest's recorder) still streams.
		if err := rc.SetWriteDeadline(time.Now().Add(sseWriteTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
			return false
		}
		if _, err := fmt.Fprint(w, frame); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")

	// Send initial connection comment
	if !send(": connected\n\n") {
		return
	}

	ch, unsubscribe := s.events.Subscribe()
	defer unsubscribe()

	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-ticker.C:
			pingEvent, _ := json.Marshal(SSEEvent{Type: "ping"})
			if !send(fmt.Sprintf("data: %s\n\n", pingEvent)) {
				return
			}
		case event, ok := <-ch:
			if !ok {
				return
			}
			data, err := json.Marshal(event)
			if err != nil {
				continue
			}
			if !send(fmt.Sprintf("data: %s\n\n", data)) {
				return
			}
		}
	}
}
