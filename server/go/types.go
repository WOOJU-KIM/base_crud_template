package main

// Frontend-compatible JSON structures (1:1 parity with src/testplan-v20/types.ts)

type TpType struct {
	ID           string `json:"id"`
	Type         string `json:"type"`
	Subtypes     string `json:"subtypes"`
	PinOrder     string `json:"pin_order"`
	OptionalPins string `json:"optional_pins"`
	Categories   string `json:"categories"`
	Polarity     string `json:"polarity"`
	Specs        string `json:"specs"`
	Memo         string `json:"memo"`
	RevNo        int    `json:"rev_no"`
}

type TpItem struct {
	ID            string   `json:"id"`
	Item          string   `json:"item"`
	UsePins       string   `json:"use_pins"`
	RequiredSpecs string   `json:"required_specs"`
	OptionalSpecs string   `json:"optional_specs"`
	Algorithm     string   `json:"algorithm"`
	Params        string   `json:"params"`
	PinMap        string   `json:"pin_map"`
	OutputMap     string   `json:"output_map"`
	Memo          string   `json:"memo"`
	SignedParams  []string `json:"signedParams"`
	RevNo         int      `json:"rev_no"`
}

type TpAlg struct {
	ID        string `json:"id"`
	Algorithm string `json:"algorithm"`
	Pins      string `json:"pins"`
	Params    string `json:"params"`
	Outputs   string `json:"outputs"`
	Memo      string `json:"memo"`
	RevNo     int    `json:"rev_no"`
}

type TpSpec struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Unit string `json:"unit"`
	Def  string `json:"def"`
}

type TpDut struct {
	ID         string            `json:"id"`
	Module     string            `json:"module"`
	Dut        string            `json:"dut"`
	Group      string            `json:"group"`
	Type       string            `json:"type"`
	Subtype    string            `json:"subtype"`
	Pins       []string          `json:"pins"`
	Items      string            `json:"items"`
	SpecValues map[string]string `json:"specValues"`
	RevNo      int               `json:"rev_no"`
}

type TpState struct {
	Types []TpType `json:"types"`
	Items []TpItem `json:"items"`
	Algs  []TpAlg  `json:"algs"`
	Specs []TpSpec `json:"specs"`
	Duts  []TpDut  `json:"duts"`
}

type StateCounts struct {
	Duts      int `json:"duts"`
	PlanItems int `json:"plan_items"`
	Types     int `json:"types"`
	Items     int `json:"items"`
	Algs      int `json:"algs"`
	Specs     int `json:"specs"`
}

type FrontendStateResponse struct {
	RevID     int64              `json:"rev_id"`
	ProcessID string             `json:"process_id"`
	PartID    string             `json:"part_id"`
	Processes []ProcessRecord    `json:"processes"`
	Parts     []PartMasterRecord `json:"parts"`
	Counts    StateCounts        `json:"counts"`
	State     TpState            `json:"state"`
}

type SyncStateRequest struct {
	State *TpState `json:"state"`
	// Also supports flat TpState payload
	Types []TpType `json:"types,omitempty"`
	Items []TpItem `json:"items,omitempty"`
	Algs  []TpAlg  `json:"algs,omitempty"`
	Specs []TpSpec `json:"specs,omitempty"`
	Duts  []TpDut  `json:"duts,omitempty"`
}

type SyncStateResponse struct {
	OK        bool   `json:"ok"`
	RevID     int64  `json:"rev_id"`
	Duts      int    `json:"duts"`
	PlanItems int    `json:"plan_items"`
	SavedAt   string `json:"saved_at"`
}

type BulkDutRecord struct {
	DutID        string            `json:"dut_id"`
	Module       string            `json:"module"`
	Dut          string            `json:"dut"`
	Group        string            `json:"group"`
	TypeCode     string            `json:"type_code"`
	Subtype      string            `json:"subtype"`
	Polarity     string            `json:"polarity"`
	Pins         map[string]string `json:"pins"`
	Specs        map[string]string `json:"specs"`
	SelectedCats []string          `json:"selected_cats"`
}

type BulkInsertRequest struct {
	Duts []BulkDutRecord `json:"duts"`
}

type BulkInsertResponse struct {
	InsertedDuts      int     `json:"inserted_duts"`
	InsertedPlanItems int     `json:"inserted_plan_items"`
	ElapsedMs         float64 `json:"elapsed_ms"`
}

type PlanItemRow struct {
	PlanItemID         string  `json:"PLAN_ITEM_ID"`
	RevID              int64   `json:"REV_ID"`
	DutID              string  `json:"DUT_ID"`
	SeqNo              int     `json:"SEQ_NO"`
	ItemKey            string  `json:"ITEM_KEY"`
	ModuleName         string  `json:"MODULE_NAME"`
	DutName            string  `json:"DUT_NAME"`
	GrpName            string  `json:"GRP_NAME"`
	DutType            string  `json:"DUT_TYPE"`
	Subtype            *string `json:"SUBTYPE"`
	Polarity           string  `json:"POLARITY"`
	MeasCode           string  `json:"MEAS_CODE"`
	SdkAlgorithm       string  `json:"SDK_ALGORITHM"`
	OutputsJSON        string  `json:"OUTPUTS_JSON"`
	ResolvedValuesJSON string  `json:"RESOLVED_VALUES_JSON"`
	ParamOwnersJSON    string  `json:"PARAM_OWNERS_JSON"`
	ErrCnt             int     `json:"ERR_CNT"`
	ErrsJSON           string  `json:"ERRS_JSON"`
	WarnsJSON          string  `json:"WARNS_JSON"`
	CreatedAt          string  `json:"CREATED_AT"`
}

type PlanQueryResponse struct {
	Total     int           `json:"total"`
	Page      int           `json:"page"`
	PageSize  int           `json:"page_size"`
	ElapsedMs float64       `json:"elapsed_ms"`
	Rows      []PlanItemRow `json:"rows"`
}
