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
	project := func(home string) string { return filepath.Join(home, ".claude", "projects", "-tmp-repo") }
	for _, tc := range []struct {
		name  string
		setup func(home string)
		want  bool
	}{
		{"saved", func(home string) {
			os.MkdirAll(project(home), 0o755)
			os.WriteFile(filepath.Join(project(home), idA+".jsonl"), []byte("{}\n"), 0o644)
		}, true},
		{"saved under another folder", func(home string) {
			dir := filepath.Join(home, ".claude", "projects", "-tmp-other")
			os.MkdirAll(project(home), 0o755)
			os.MkdirAll(dir, 0o755)
			os.WriteFile(filepath.Join(dir, idA+".jsonl"), []byte("{}\n"), 0o644)
		}, true},
		{"never saved", func(home string) {
			os.MkdirAll(project(home), 0o755)
			os.WriteFile(filepath.Join(project(home), idB+".jsonl"), []byte("{}\n"), 0o644)
		}, false},
		{"no projects folder", func(string) {}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			home := t.TempDir()
			tc.setup(home)
			if got := ClaudeSaved(home, idA); got != tc.want {
				t.Errorf("ClaudeSaved = %v, want %v", got, tc.want)
			}
		})
	}
}
