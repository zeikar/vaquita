package convid

import (
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

var claudeStart = time.Date(2026, 10, 23, 10, 0, 0, 0, time.UTC)

func writePidFile(t *testing.T, home string, pid int, content string) {
	t.Helper()
	dir := filepath.Join(home, ".claude", "sessions")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, strconv.Itoa(pid)+".json"), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func pidJSON(id string, startedAt time.Time) string {
	return `{"pid":1,"sessionId":"` + id + `","cwd":"/tmp/repo","startedAt":` + strconv.FormatInt(startedAt.UnixMilli(), 10) + `,"status":"idle","extra":{"a":1}}`
}

func TestReadClaude(t *testing.T) {
	member := func(pid, pgid int, start time.Time) Member { return Member{PID: pid, PGID: pgid, Start: start} }
	m1 := member(100, 100, claudeStart)
	for _, tc := range []struct {
		name    string
		files   map[int]string
		members []Member
		fg      int
		want    string
	}{
		{"member file", map[int]string{100: pidJSON(idA, claudeStart)}, []Member{m1}, 100, idA},
		{"no directory", nil, []Member{m1}, 100, ""},
		{"pid is no member", map[int]string{200: pidJSON(idA, claudeStart)}, []Member{m1}, 100, ""},
		{"garbage", map[int]string{100: "{nope"}, []Member{m1}, 100, ""},
		{"no sessionId", map[int]string{100: `{"pid":100}`}, []Member{m1}, 100, ""},
		{"bad sessionId", map[int]string{100: pidJSON("not-a-uuid", claudeStart)}, []Member{m1}, 100, ""},
		{"foreground wins", map[int]string{
			100: pidJSON(idA, claudeStart.Add(time.Second)),
			200: pidJSON(idB, claudeStart),
		}, []Member{member(100, 100, claudeStart), member(200, 200, claudeStart)}, 200, idB},
		{"parent wins over a child in the foreground group", map[int]string{
			100: pidJSON(idA, claudeStart),
			200: pidJSON(idB, claudeStart.Add(time.Second)),
		}, []Member{member(100, 100, claudeStart), member(200, 100, claudeStart)}, 100, idA},
		{"parent wins whatever the member order", map[int]string{
			100: pidJSON(idA, claudeStart),
			200: pidJSON(idB, claudeStart.Add(time.Second)),
		}, []Member{member(200, 100, claudeStart), member(100, 100, claudeStart)}, 100, idA},
		{"newer without foreground", map[int]string{
			100: pidJSON(idA, claudeStart),
			200: pidJSON(idB, claudeStart.Add(time.Second)),
		}, []Member{member(100, 100, claudeStart), member(200, 200, claudeStart)}, 999, idB},
		{"preferred file lacks sessionId", map[int]string{
			100: pidJSON(idA, claudeStart),
			200: `{"startedAt":` + strconv.FormatInt(claudeStart.UnixMilli(), 10) + `}`,
		}, []Member{member(100, 100, claudeStart), member(200, 200, claudeStart)}, 200, ""},
		{"preferred file has a bad sessionId", map[int]string{
			100: pidJSON(idA, claudeStart),
			200: pidJSON("not-a-uuid", claudeStart),
		}, []Member{member(100, 100, claudeStart), member(200, 200, claudeStart)}, 200, ""},
		{"no startedAt skips the reuse check", map[int]string{100: `{"sessionId":"` + idA + `"}`}, []Member{m1}, 100, idA},
		{"stale startedAt", map[int]string{100: pidJSON(idA, claudeStart.Add(-60*time.Second))}, []Member{m1}, 100, ""},
		{"startedAt written after a slow trust prompt", map[int]string{100: pidJSON(idA, claudeStart.Add(25*time.Second))}, []Member{m1}, 100, idA},
	} {
		t.Run(tc.name, func(t *testing.T) {
			home := t.TempDir()
			for pid, c := range tc.files {
				writePidFile(t, home, pid, c)
			}
			if got := ReadClaude(home, tc.members, tc.fg); got != tc.want {
				t.Fatalf("ReadClaude = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestClaudeSaved(t *testing.T) {
	write := func(t *testing.T, home, folder, id string) {
		t.Helper()
		dir := filepath.Join(home, ".claude", "projects", folder)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, id+".jsonl"), []byte("{}\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		name  string
		setup func(t *testing.T, home string)
		want  bool
	}{
		{"saved", func(t *testing.T, home string) { write(t, home, "-tmp-repo", idA) }, true},
		{"saved under another folder", func(t *testing.T, home string) {
			write(t, home, "-tmp-repo", idB)
			write(t, home, "-tmp-other", idA)
		}, true},
		{"never saved", func(t *testing.T, home string) {
			write(t, home, "-tmp-repo", idB)
			if err := os.WriteFile(filepath.Join(home, ".claude", "projects", ".DS_Store"), nil, 0o644); err != nil {
				t.Fatal(err)
			}
		}, false},
		{"saved among many folders", func(t *testing.T, home string) {
			for i := range 150 {
				write(t, home, "-tmp-repo"+strconv.Itoa(i), idB)
			}
			write(t, home, "-tmp-repo-last", idA)
		}, true},
		{"no projects folder", func(*testing.T, string) {}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			home := t.TempDir()
			tc.setup(t, home)
			if got := ClaudeSaved(home, idA); got != tc.want {
				t.Errorf("ClaudeSaved = %v, want %v", got, tc.want)
			}
		})
	}

	// A home whose path a glob would read as a pattern.
	home := filepath.Join(t.TempDir(), "[x]")
	write(t, home, "-tmp-repo", idA)
	if !ClaudeSaved(home, idA) {
		t.Errorf("ClaudeSaved under %q = false, want true", home)
	}
}
