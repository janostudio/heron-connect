package core

import (
	"errors"
	"testing"
)

// Deleting a conversation from the web list has to respect one boundary: a
// session with work in flight cannot go, because the engine would keep writing
// into a record the list no longer shows. Everything else — including the
// session its key is currently bound to — is deletable, which is what makes the
// list usable at all: a web conversation is always the bound one for its own
// key, so refusing that case would make every conversation undeletable.
func TestDeleteSessionByID(t *testing.T) {
	e := newTestEngine()
	sessions := e.GetSessions()
	s := sessions.GetOrCreateActive("web:user1")
	idToKey, _ := sessions.SessionKeyMap()
	key := idToKey[s.ID]
	if key == "" {
		t.Fatalf("session %q has no owning key", s.ID)
	}

	t.Run("refuses a session with a turn in flight", func(t *testing.T) {
		e.interactiveStates[key] = &interactiveState{cancelCh: make(chan struct{})}
		defer delete(e.interactiveStates, key)

		err := e.DeleteSessionByID(s.ID)
		if !errors.Is(err, ErrSessionBusy) {
			t.Fatalf("expected ErrSessionBusy, got %v", err)
		}
		if sessions.FindByID(s.ID) == nil {
			t.Fatal("a refused delete must leave the record in place")
		}
	})

	t.Run("refuses a session waiting on a permission answer", func(t *testing.T) {
		e.interactiveStates[key] = &interactiveState{pending: &pendingPermission{Resolved: make(chan struct{})}}
		defer delete(e.interactiveStates, key)

		if err := e.DeleteSessionByID(s.ID); !errors.Is(err, ErrSessionBusy) {
			t.Fatalf("expected ErrSessionBusy, got %v", err)
		}
	})

	t.Run("deletes an idle session, even though its key is bound to it", func(t *testing.T) {
		delete(e.interactiveStates, key)

		if err := e.DeleteSessionByID(s.ID); err != nil {
			t.Fatalf("delete: %v", err)
		}
		if sessions.FindByID(s.ID) != nil {
			t.Fatal("session still present after delete")
		}
		// The binding must go with the record, otherwise the next message would
		// resurrect a conversation the list no longer shows.
		if got := sessions.ActiveSessionID("web:user1"); got == s.ID {
			t.Fatalf("binding still points at the deleted session %q", s.ID)
		}
	})

	t.Run("reports an unknown id as not found", func(t *testing.T) {
		if err := e.DeleteSessionByID("nope"); !errors.Is(err, ErrSessionNotFound) {
			t.Fatalf("expected ErrSessionNotFound, got %v", err)
		}
		if err := e.DeleteSessionByID(""); !errors.Is(err, ErrSessionNotFound) {
			t.Fatalf("expected ErrSessionNotFound for empty id, got %v", err)
		}
	})
}
