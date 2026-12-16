package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(payload)
}

func newTestplanHandler(store *TestplanDB) http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("/api/testplan/health", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		info, err := store.GetFrontendState()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":            true,
			"engine":        "go-net-http",
			"db_path":       store.DBPath,
			"oracle_schema": "server/schema_oracle.sql",
			"rev_id":        info.RevID,
			"counts":        info.Counts,
		})
	})

	mux.HandleFunc("/api/testplan/state", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		partID := strings.TrimSpace(r.URL.Query().Get("part_id"))
		info, err := store.GetFrontendStateForPart(partID)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, info)
	})

	// Process ID & Part Master hierarchy endpoints
	mux.HandleFunc("/api/testplan/hierarchy", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		procs, parts, err := store.ListProcessesAndParts()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"processes": procs,
			"parts":     parts,
		})
	})

	mux.HandleFunc("/api/testplan/processes", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Failed to read request body"})
			return
		}
		var payload CreateProcessPayload
		if err := json.Unmarshal(body, &payload); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("Invalid JSON: %v", err)})
			return
		}
		proc, basePart, err := store.CreateProcess(payload)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":        true,
			"process":   proc,
			"base_part": basePart,
		})
	})

	mux.HandleFunc("/api/testplan/parts", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Failed to read request body"})
			return
		}
		var payload CreatePartMasterPayload
		if err := json.Unmarshal(body, &payload); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("Invalid JSON: %v", err)})
			return
		}
		part, err := store.CreatePartMaster(payload)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":   true,
			"part": part,
		})
	})

	mux.HandleFunc("/api/testplan/parts/compare", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		baseID := strings.TrimSpace(r.URL.Query().Get("base_part_id"))
		targetID := strings.TrimSpace(r.URL.Query().Get("target_part_id"))
		res, err := store.ComparePartMasters(baseID, targetID)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, res)
	})

	mux.HandleFunc("/api/testplan/state/sync", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, 64<<20))
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Failed to read request body"})
			return
		}
		if len(strings.TrimSpace(string(body))) == 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Empty JSON payload"})
			return
		}
		var req SyncStateRequest
		if err := json.Unmarshal(body, &req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("Invalid JSON: %v", err)})
			return
		}
		var target TpState
		if req.State != nil {
			target = *req.State
		} else {
			target = TpState{
				Types: req.Types,
				Items: req.Items,
				Algs:  req.Algs,
				Specs: req.Specs,
				Duts:  req.Duts,
			}
		}
		res, err := store.SyncFrontendState(target)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, res)
	})

	mux.HandleFunc("/api/testplan/duts/bulk", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, 128<<20))
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Failed to read request body"})
			return
		}
		var req BulkInsertRequest
		if err := json.Unmarshal(body, &req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("Invalid JSON: %v", err)})
			return
		}
		res, err := store.BulkInsertDuts(req.Duts)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, res)
	})

	mux.HandleFunc("/api/testplan/plan", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		qs := r.URL.Query()
		page, _ := strconv.Atoi(qs.Get("page"))
		if page < 1 {
			page = 1
		}
		pageSizeStr := qs.Get("page_size")
		if pageSizeStr == "" {
			pageSizeStr = qs.Get("limit")
		}
		pageSize, _ := strconv.Atoi(pageSizeStr)
		if pageSize < 1 {
			pageSize = 50
		}
		dutType := qs.Get("type")
		measCode := qs.Get("meas_code")
		errOnly := qs.Get("err_only") == "1" || strings.EqualFold(qs.Get("err_only"), "true")
		q := qs.Get("q")

		res, err := store.QueryPlanPaginated(page, pageSize, dutType, measCode, errOnly, q)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, res)
	})

	mux.HandleFunc("/api/testplan/reset", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		seedCounts, err := store.SeedFromJSON(store.SeedPath)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		_ = store.ClearApprovalsAndLocks()
		info, err := store.GetFrontendState()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":         true,
			"duts":       seedCounts["duts"],
			"plan_items": seedCounts["plan_items"],
			"rev_id":     info.RevID,
			"counts":     info.Counts,
			"state":      info.State,
		})
	})

	// Row-level active locks endpoint
	mux.HandleFunc("/api/testplan/locks", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodGet {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		locks, err := store.ListActiveLocks()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"locks": locks})
	})

	// Approval workflow endpoints (N-stage ChangeSet + Row-Level Locks + Interlocks)
	mux.HandleFunc("/api/testplan/approvals", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method == http.MethodGet {
			list, err := store.ListApprovalRequests()
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
				return
			}
			locks, _ := store.ListActiveLocks()
			writeJSON(w, http.StatusOK, map[string]any{
				"requests": list,
				"locks":    locks,
			})
			return
		}
		if r.Method == http.MethodPost {
			body, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
			if err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Failed to read body"})
				return
			}
			var payload CreateApprovalPayload
			if err := json.Unmarshal(body, &payload); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("Invalid JSON: %v", err)})
				return
			}
			req, err := store.CreateApprovalRequest(payload)
			if err != nil {
				var ce *ConflictError
				if errors.As(err, &ce) {
					writeJSON(w, http.StatusConflict, ce)
					return
				}
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "request": req})
			return
		}
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
	})

	mux.HandleFunc("/api/testplan/approvals/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		rest := strings.TrimPrefix(r.URL.Path, "/api/testplan/approvals/")
		parts := strings.Split(rest, "/")
		if len(parts) != 2 {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "Not found: " + r.URL.Path})
			return
		}
		reqID, err := strconv.ParseInt(parts[0], 10, 64)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid request id"})
			return
		}
		action := parts[1]
		if action == "cancel" {
			if err := store.CancelApproval(reqID); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		if action == "decide" {
			body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
			if err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Failed to read body"})
				return
			}
			var payload DecideApprovalPayload
			if err := json.Unmarshal(body, &payload); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("Invalid JSON: %v", err)})
				return
			}
			updated, err := store.DecideApproval(reqID, payload)
			if err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "request": updated})
			return
		}
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Unknown approval action: " + action})
	})

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/testplan/") {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "Not found: " + r.URL.Path})
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func resolveDefaultPaths() (string, string) {
	dbPath := os.Getenv("DB_PATH")
	seedPath := os.Getenv("SEED_PATH")
	cwd, _ := os.Getwd()

	if dbPath == "" {
		// Support running from workspace root or server/go
		if filepath.Base(cwd) == "go" {
			dbPath = filepath.Join(cwd, "..", "testplan_v20.db")
		} else {
			dbPath = filepath.Join(cwd, "server", "testplan_v20.db")
		}
	}
	if seedPath == "" {
		if filepath.Base(cwd) == "go" {
			seedPath = filepath.Join(cwd, "..", "..", "src", "testplan-v20", "seedData.json")
		} else {
			seedPath = filepath.Join(cwd, "src", "testplan-v20", "seedData.json")
		}
	}
	return dbPath, seedPath
}

func main() {
	port := os.Getenv("PORT")
	if port == "" {
		port = "8090"
	}
	dbPath, seedPath := resolveDefaultPaths()
	store, err := OpenTestplanDB(dbPath, seedPath)
	if err != nil {
		log.Fatalf("Failed to initialize TestplanDB: %v", err)
	}
	defer store.Close()

	addr := "127.0.0.1:" + port
	log.Printf("Testplan v20 Go API Server listening on http://%s (DB: %s)", addr, dbPath)
	if err := http.ListenAndServe(addr, newTestplanHandler(store)); err != nil {
		log.Fatalf("Server stopped: %v", err)
	}
}
