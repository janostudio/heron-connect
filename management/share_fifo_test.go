//go:build unix

package management

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"syscall"
	"testing"
)

// TestShare_FIFOIsNeitherShareableNorAvailable pins "available" to what
// serveShare can actually do.
//
// A FIFO exists on disk and is not a directory, so a plain "is it a directory"
// check would call it shareable — but opening it for reading blocks until a
// writer appears, which is not a file a link can serve. It must be refused at
// creation time, and a record persisted for one must read as unavailable
// without the listing blocking on an open.
func TestShare_FIFOIsNeitherShareableNorAvailable(t *testing.T) {
	dir := t.TempDir()
	if err := syscall.Mkfifo(filepath.Join(dir, "pipe"), 0o644); err != nil {
		t.Fatalf("mkfifo: %v", err)
	}
	ts, store := newShareMgmtServer(t, "tok", map[string]string{"proj": dir})

	body, _ := json.Marshal(map[string]string{"project": "proj", "path": "pipe"})
	resp, raw := doReq(t, http.MethodPost, ts.URL+"/api/v1/share", "tok", body)
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 when sharing a FIFO, got %d: %s", resp.StatusCode, raw)
	}

	// Seed the record directly: an older build (or a hand-edited shares file)
	// can contain one, and the listing still has to describe it honestly.
	if _, err := store.Create("proj", "pipe", "pipe", ShareMeta{}); err != nil {
		t.Fatalf("seed share: %v", err)
	}
	shares := listSharesViaAPI(t, ts, "tok", "proj")
	if len(shares) != 1 {
		t.Fatalf("expected the seeded record, got %d: %v", len(shares), shares)
	}
	if available, ok := shares[0]["available"].(bool); !ok || available {
		t.Errorf("a FIFO must be reported as unavailable, got %v", shares[0]["available"])
	}
}
