# Testplan v20 DB 설계서 (Oracle 19c / 21c / 23ai 기준)

> **대상 시스템**: Testplan v20 (Test 기준정보 · 공법/Part Master 계층 Test Plan · N단 결재 및 동시성 제어)
> **표준 접두사**: 전체 16개 테이블 모두 **`TP_`** 접두사로 통일
> **DDL 원본**: [`server/schema_oracle.sql`](../server/schema_oracle.sql)
> **백엔드 구현**: Go (`server/go/db.go`, `server/go/hierarchy.go`, `server/go/approval.go`) — 개발/검증은 Oracle 호환 SQLite WAL, 양산은 Oracle 그대로 이식 가능

---

## 1. 설계 원칙 및 핵심 아키텍처

1. **10만 줄+ 양산 확장성 (`TP_DUT` / `TP_PLAN_ITEM`)**
   - `TP_DUT`의 핀·스펙·카테고리 선택값은 **Key-Value JSON (`PINS_JSON`, `SPECS_JSON`, `SELECTED_CATS_JSON`)**으로 저장해, 추후 Type에 핀이나 스펙이 동적 추가되어도 기존 10만 행의 컬럼 밀림(Shift) 오류가 발생하지 않습니다.
   - 최종 테스트플랜은 **`TP_PLAN_ITEM`에 사전 구체화(Materialized)**하고 복합 인덱스를 적용해 10만 행 이상에서도 필터/페이지네이션 조회를 `2~5ms` 수준으로 유지합니다.
2. **운영본(Published) / 작업본(ChangeSet) 완전 분리**
   - 코어 10개 테이블(`TP_TYPE`, `TP_CATEGORY`, `TP_ALGORITHM`, `TP_DUT`, `TP_PLAN_ITEM` 등)은 **항상 최종 승인된 공식 운영본만 보관**합니다.
   - 결재 상신 시 전체 DB 스냅샷 대신 **실제 변경된 요소만 `TP_APPROVAL_CHANGE`에 저장**하므로 10만 행 양산 환경에서도 결재 데이터 용량이 최소화됩니다.
3. **요소별 개별 버전 (`REV_NO`) + Part 스코프 동시성 락 (`TP_APPROVAL_LOCK`)**
   - `TP_TYPE`, `TP_CATEGORY`, `TP_ALGORITHM`, `TP_DUT` 각 행마다 독립 `REV_NO`를 관리해, 승인 시 **변경된 요소(모듈)의 버전만 `+1`** 됩니다.
   - `TP_APPROVAL_LOCK`에 `PRIMARY KEY (ENTITY_TYPE, ENTITY_KEY, PART_ID)` 제약을 걸어, 기준정보는 전역(`PART_ID=''`), 모듈은 Part별(`PART_ID='<PROCESS_ID>::<PART_CODE>'`)로 **중복 결재·덮어쓰기를 물리적으로 차단**하면서도 서로 다른 Part의 동일 모듈명은 병렬 작업이 가능합니다.
4. **공법(`TP_PROCESS`) → 기본 / Part Master(`TP_PART_MASTER`) 독립 복제 계층**
   - 모든 공법(`PROCESS_ID`)은 반드시 1개의 `기본 (표준)` (`PART_CODE='__BASE__'`, `IS_BASE=1`)을 가지며, 파생 `Part Master`는 `기본`과 동급 형제 노드로 존재합니다.
   - 각 `TP_PART_MASTER`는 **자신만의 독립된 `TP_PLAN_REVISION(REV_ID)`과 독립된 `TP_DUT` 세트**를 소유합니다. 파생 시 원본의 `TP_DUT`를 Deep Clone하므로, 이후 원본(`기본`)을 수정해도 파생 Part에 의도치 않은 영향이 전파되지 않습니다.

---

## 2. 전체 테이블 목록 (16개 — 전원 `TP_` 접두사)

| # | 영역 | 테이블명 | 역할 | 개별 버전(`REV_NO`) |
| :-: | :--- | :--- | :--- | :-: |
| 1 | 기준정보 | `TP_SPEC_DEF` | 스펙 사전 마스터 (단위·기본값) | - |
| 2 | 기준정보 | `TP_TYPE` | 소자 Type 마스터 (`FET`, `CAP`, `RES` 등) | **O** |
| 3 | 기준정보 | `TP_TYPE_PIN` | Type별 필수/옵션 핀 슬롯 정의 (1:N) | - |
| 4 | 기준정보 | `TP_ALGORITHM` | SDK 측정 알고리즘 마스터 | **O** |
| 5 | 기준정보 | `TP_CATEGORY` | 측정 Category 마스터 (Type ↔ Algorithm 브릿지) | **O** |
| 6 | 기준정보 | `TP_TYPE_CATEGORY` | Type ↔ Category N:M 매핑 및 테스트 순서 | - |
| 7 | 계층 | `TP_PROCESS` | 최상위 공법(Process ID) 마스터 (`N2_LOGIC`, `N3E_MOBILE` 등) | - |
| 8 | 계층 | `TP_PART_MASTER` | 공법 하위 `기본(__BASE__)` 및 파생 Part Master (각 독립 `REV_ID` 소유) | - |
| 9 | 플랜/DUT | `TP_PLAN_REVISION` | 테스트플랜 리비전 헤더 (`DRAFT`/`RELEASED`/`ARCHIVED`) | - |
| 10 | 플랜/DUT | `TP_DUT` | 모듈·DUT·스펙 입력 마스터 (10만 행+, Part별 독립 `REV_ID`) | **O** |
| 11 | 플랜/DUT | `TP_PLAN_ITEM` | 최종 계산·구체화된 테스트플랜 (10만 행+) | - |
| 12 | 감사 로그 | `TP_CHANGE_LOG` | 엔티티 변경 감사 로그 | - |
| 13 | 결재/락 | `TP_APPROVAL_REQUEST` | 결재 요청 헤더 (제목·작성자·`PART_ID`·상태·진행 단계·Diff) | - |
| 14 | 결재/락 | `TP_APPROVAL_STEP` | N단 결재선 단계 (결재/합의·승인자·의견·시각) | - |
| 15 | 결재/락 | `TP_APPROVAL_CHANGE` | 결재 포함 변경 요소(ChangeSet: `ADD`/`MODIFY`/`DELETE`) | `BASE_REV`/`NEW_REV` |
| 16 | 결재/락 | `TP_APPROVAL_LOCK` | 활성 행/모듈 단위 결재 락 (**`(ENTITY_TYPE, ENTITY_KEY, PART_ID)` PK 보장**) | - |

---

## 3. ERD (Entity Relationship Diagram)

```mermaid
erDiagram
    TP_PROCESS ||--o{ TP_PART_MASTER : "has base and derived parts"
    TP_PLAN_REVISION ||--|| TP_PART_MASTER : "owned independently by"
    TP_TYPE ||--o{ TP_TYPE_PIN : "has pin slots"
    TP_TYPE ||--o{ TP_TYPE_CATEGORY : "maps categories"
    TP_CATEGORY ||--o{ TP_TYPE_CATEGORY : "mapped to types"
    TP_ALGORITHM ||--o{ TP_CATEGORY : "executes"
    TP_TYPE ||--o{ TP_DUT : "typed by"
    TP_PLAN_REVISION ||--o{ TP_DUT : "contains"
    TP_PLAN_REVISION ||--o{ TP_PLAN_ITEM : "snapshots"
    TP_DUT ||--o{ TP_PLAN_ITEM : "materializes"

    TP_APPROVAL_REQUEST ||--o{ TP_APPROVAL_STEP : "N-stage steps"
    TP_APPROVAL_REQUEST ||--o{ TP_APPROVAL_CHANGE : "changed entities"
    TP_APPROVAL_REQUEST ||--o{ TP_APPROVAL_LOCK : "holds active locks"

    TP_PROCESS {
        VARCHAR2 PROCESS_ID PK
        VARCHAR2 PROCESS_DESC
    }
    TP_PART_MASTER {
        VARCHAR2 PART_ID PK
        VARCHAR2 PROCESS_ID FK
        VARCHAR2 PART_CODE
        VARCHAR2 PART_LABEL
        NUMBER IS_BASE
        VARCHAR2 SOURCE_PART_ID
        NUMBER REV_ID FK
    }

    TP_TYPE {
        VARCHAR2 TYPE_CODE PK
        VARCHAR2 SUBTYPES
        VARCHAR2 POLARITY_RULE
        CLOB SPECS_CSV
        NUMBER REV_NO
    }
    TP_CATEGORY {
        VARCHAR2 CATEGORY_CODE PK
        VARCHAR2 ALGORITHM_ID FK
        CLOB REQUIRED_SPECS
        CLOB PARAMS_EXPR
        NUMBER REV_NO
    }
    TP_ALGORITHM {
        VARCHAR2 ALGORITHM_ID PK
        VARCHAR2 SDK_NAME
        CLOB PARAMS_DEF
        NUMBER REV_NO
    }
    TP_DUT {
        VARCHAR2 DUT_ID PK
        NUMBER REV_ID FK
        VARCHAR2 MODULE_NAME
        VARCHAR2 DUT_NAME
        VARCHAR2 GRP_NAME
        VARCHAR2 TYPE_CODE FK
        CLOB PINS_JSON
        CLOB SPECS_JSON
        CLOB SELECTED_CATS_JSON
        NUMBER REV_NO
    }
    TP_PLAN_ITEM {
        VARCHAR2 PLAN_ITEM_ID PK
        NUMBER REV_ID FK
        VARCHAR2 DUT_ID FK
        NUMBER SEQ_NO
        VARCHAR2 MEAS_CODE
        NUMBER ERR_CNT
    }
    TP_APPROVAL_REQUEST {
        NUMBER REQUEST_ID PK
        VARCHAR2 TITLE
        VARCHAR2 REQUESTER
        VARCHAR2 PART_ID
        VARCHAR2 STATUS
        NUMBER CURRENT_STEP
        NUMBER TOTAL_STEPS
    }
    TP_APPROVAL_CHANGE {
        NUMBER CHANGE_ID PK
        NUMBER REQUEST_ID FK
        VARCHAR2 ENTITY_TYPE
        VARCHAR2 ENTITY_KEY
        VARCHAR2 OP_TYPE
        NUMBER BASE_REV
        NUMBER NEW_REV
    }
    TP_APPROVAL_LOCK {
        VARCHAR2 ENTITY_TYPE PK
        VARCHAR2 ENTITY_KEY PK
        VARCHAR2 PART_ID PK
        NUMBER REQUEST_ID FK
        VARCHAR2 LOCKED_BY
    }
```

---

## 4. 테이블별 상세 컬럼 명세

### 4.1 기준정보 영역 (6개)

#### 1) `TP_SPEC_DEF` (스펙 사전)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `SPEC_KEY` | `VARCHAR2(64)` | N | - | **PK**, 스펙 키 (`vdd`, `width`, `length`, `polarity` 등) |
| `UNIT` | `VARCHAR2(32)` | Y | - | 단위 (`V`, `um`, `A` 등) |
| `DEFAULT_VAL` | `VARCHAR2(128)` | Y | - | 기본값 |
| `CREATED_AT` / `UPDATED_AT` | `TIMESTAMP` | N | `SYSTIMESTAMP` | 생성/수정 일시 |

#### 2) `TP_TYPE` (소자 Type 마스터)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `TYPE_CODE` | `VARCHAR2(64)` | N | - | **PK**, 소자 타입 코드 (`FET`, `CAP`, `RES` 등) |
| `SUBTYPES` | `VARCHAR2(256)` | Y | - | 허용 Subtype 목록 |
| `POLARITY_RULE` | `VARCHAR2(32)` | Y | - | 극성 규칙 (`N/P`, `N`, `P` 등) |
| `SPECS_CSV` | `CLOB` | Y | - | 사용 스펙 키 목록 |
| `MEMO` | `VARCHAR2(1000)` | Y | - | 비고 |
| `REV_NO` | `NUMBER(10)` | N | `1` | **개별 버전** (승인 시 `+1`) |
| `CREATED_AT` / `UPDATED_AT` | `TIMESTAMP` | N | `SYSTIMESTAMP` | 생성/수정 일시 |

#### 3) `TP_TYPE_PIN` (Type별 핀 슬롯 정의)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `TYPE_CODE` | `VARCHAR2(64)` | N | - | **PK, FK** → `TP_TYPE(TYPE_CODE)` `ON DELETE CASCADE` |
| `PIN_NAME` | `VARCHAR2(64)` | N | - | **PK**, 핀 명칭 (`DRAIN`, `GATE`, `SOURCE`, `BULK`, `SUB` 등) |
| `SORT_ORDER` | `NUMBER(5)` | N | - | 핀 표시 순서 |
| `IS_REQUIRED` | `NUMBER(1)` | N | `1` | `1`=필수 핀, `0`=옵션 핀 (`CHECK IN (0, 1)`) |

#### 4) `TP_ALGORITHM` (SDK 알고리즘 마스터)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `ALGORITHM_ID` | `VARCHAR2(160)` | N | - | **PK**, 알고리즘 식별자 (`dc_parametric_pin_table` 등) |
| `SDK_NAME` | `VARCHAR2(128)` | N | - | SDK 알고리즘명 (슬래시 앞 원명) |
| `VARIANT` | `VARCHAR2(128)` | Y | - | 파생 변형명 |
| `PINS_DEF` | `CLOB` | Y | - | 지원 핀 목록 정의 |
| `PARAMS_DEF` | `CLOB` | Y | - | `[소자]` / `[테스트]` 파라미터 정의 |
| `OUTPUTS_DEF` | `CLOB` | Y | - | 측정 출력 채널 정의 |
| `MEMO` | `VARCHAR2(1000)` | Y | - | 비고 |
| `REV_NO` | `NUMBER(10)` | N | `1` | **개별 버전** (승인 시 `+1`) |
| `CREATED_AT` / `UPDATED_AT` | `TIMESTAMP` | N | `SYSTIMESTAMP` | 생성/수정 일시 |

#### 5) `TP_CATEGORY` (측정 Category 마스터)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `CATEGORY_CODE` | `VARCHAR2(64)` | N | - | **PK**, 측정 카테고리 코드 (`IOFF`, `VT`, `IDSAT` 등) |
| `ALGORITHM_ID` | `VARCHAR2(160)` | Y | - | **FK** → `TP_ALGORITHM(ALGORITHM_ID)` `ON DELETE SET NULL` |
| `USE_PINS` | `VARCHAR2(512)` | Y | - | 사용 핀 지정 |
| `REQUIRED_SPECS` | `CLOB` | Y | - | 필수 스펙 키 목록 |
| `OPTIONAL_SPECS` | `CLOB` | Y | - | 선택 스펙 키 목록 |
| `PIN_MAP` | `CLOB` | Y | - | 알고리즘 핀 매핑 (`PIN01=DRAIN` 등) |
| `PARAMS_EXPR` | `CLOB` | Y | - | 파라미터 수식/고정값 정의 |
| `OUTPUT_MAP` | `CLOB` | Y | - | 출력 채널 매핑 (`MEAS_VALUE01=IDOFF` 등) |
| `SIGNED_PARAMS_JSON` | `CLOB` | Y | - | 극성 부호(`±`) 적용 대상 파라미터 JSON (`IS JSON`) |
| `MEMO` | `VARCHAR2(1000)` | Y | - | 비고 |
| `REV_NO` | `NUMBER(10)` | N | `1` | **개별 버전** (승인 시 `+1`) |
| `CREATED_AT` / `UPDATED_AT` | `TIMESTAMP` | N | `SYSTIMESTAMP` | 생성/수정 일시 |

#### 6) `TP_TYPE_CATEGORY` (Type ↔ Category N:M 매핑)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `TYPE_CODE` | `VARCHAR2(64)` | N | - | **PK, FK** → `TP_TYPE(TYPE_CODE)` `ON DELETE CASCADE` |
| `CATEGORY_CODE` | `VARCHAR2(64)` | N | - | **PK, FK** → `TP_CATEGORY(CATEGORY_CODE)` `ON DELETE CASCADE` |
| `SORT_ORDER` | `NUMBER(5)` | N | `1` | 최종 테스트플랜 생성 순서 |

---

### 4.2 공법 · Part Master 계층 영역 (2개)

#### 7) `TP_PROCESS` (최상위 공법 마스터)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `PROCESS_ID` | `VARCHAR2(64)` | N | - | **PK**, 공법 식별자 (`N2_LOGIC`, `N3E_MOBILE`, `SF4X_AUTO` 등) |
| `PROCESS_DESC` | `VARCHAR2(256)` | Y | - | 공법 설명 |
| `CREATED_AT` / `UPDATED_AT` | `TIMESTAMP` | N | `SYSTIMESTAMP` | 생성/수정 일시 |

#### 8) `TP_PART_MASTER` (기본 및 파생 Part Master — 독립 복제 단위)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `PART_ID` | `VARCHAR2(128)` | N | - | **PK**, 복합 식별자 (`<PROCESS_ID>::<PART_CODE>`, 예: `N2_LOGIC::__BASE__`, `N2_LOGIC::PART_A_LP`) |
| `PROCESS_ID` | `VARCHAR2(64)` | N | - | **FK** → `TP_PROCESS(PROCESS_ID)` `ON DELETE CASCADE` |
| `PART_CODE` | `VARCHAR2(64)` | N | - | Part 코드 (`__BASE__`는 공정 표준 기본, 그 외 파생 Part 코드) |
| `PART_LABEL` | `VARCHAR2(128)` | N | - | 화면 표시명 (`기본 (표준)` 또는 Part 코드) |
| `IS_BASE` | `NUMBER(1)` | N | `0` | `1`=공정 기본(표준), `0`=파생 Part (`CHECK IN (0, 1)`) |
| `SOURCE_PART_ID` | `VARCHAR2(128)` | Y | - | 독립 복제 시 복사 원본 `PART_ID` (이력 추적용) |
| `REV_ID` | `NUMBER(19)` | N | - | **FK** → `TP_PLAN_REVISION(REV_ID)` `ON DELETE CASCADE` (**각 Part별 독립 Test Plan 리비전**) |
| `MEMO` | `VARCHAR2(500)` | Y | - | 비고 |
| `CREATED_AT` / `UPDATED_AT` | `TIMESTAMP` | N | `SYSTIMESTAMP` | 생성/수정 일시 |
| *(복합 유일 제약)* | `UQ_TP_PART_CODE` | - | - | **`UNIQUE (PROCESS_ID, PART_CODE)`** |

> **사내 마스터 DB 연동 포인트**: UI의 `공법+대상 추가` 모달은 사내 별도 기준 DB 테이블에서 `SELECT DISTINCT PROCESS_ID, PART_MASTER FROM <사내_테이블>`로 후보를 조회·선택하여 `TP_PROCESS` / `TP_PART_MASTER`에 등록하는 구조입니다. 신규 공법 등록 시 해당 공법의 `기본 (표준)`(`__BASE__`)이 항상 1개 자동 생성됩니다.

---

### 4.3 플랜 · DUT · 감사 로그 영역 (4개)

#### 7) `TP_PLAN_REVISION` (테스트플랜 리비전 헤더)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `REV_ID` | `NUMBER(19)` | N | `IDENTITY` | **PK**, 리비전 ID |
| `REV_NAME` | `VARCHAR2(128)` | N | - | 리비전 명칭 |
| `STATUS` | `VARCHAR2(16)` | N | `'DRAFT'` | `CHECK IN ('DRAFT', 'RELEASED', 'ARCHIVED')` |
| `CREATED_AT` / `UPDATED_AT` | `TIMESTAMP` | N | `SYSTIMESTAMP` | 생성/수정 일시 |

#### 8) `TP_DUT` (모듈 · DUT · 스펙 입력)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `DUT_ID` | `VARCHAR2(64)` | N | - | **PK**, DUT 고유 ID |
| `REV_ID` | `NUMBER(19)` | N | - | **FK** → `TP_PLAN_REVISION(REV_ID)` `ON DELETE CASCADE` |
| `MODULE_NAME` | `VARCHAR2(64)` | N | - | 모듈명 (`TEG_M01` 등) |
| `DUT_NAME` | `VARCHAR2(128)` | N | - | DUT명 (`NFET_01` 등) |
| `GRP_NAME` | `VARCHAR2(64)` | N | `'DEFAULT'` | 그룹명 (`NOM`, `LVT`, `HVT` 등) |
| `TYPE_CODE` | `VARCHAR2(64)` | N | - | **FK** → `TP_TYPE(TYPE_CODE)` |
| `SUBTYPE` | `VARCHAR2(64)` | N | `'DEFAULT'` | Subtype |
| `POLARITY` | `VARCHAR2(8)` | Y | - | 극성 (`N`/`P`) |
| `PINS_JSON` | `CLOB` | N | - | 핀 배정 Key-Value JSON (`{"DRAIN":"1","GATE":"2",...}`) |
| `SPECS_JSON` | `CLOB` | N | - | 스펙 값 Key-Value JSON (`{"vdd":"0.85","width":"1.0",...}`) |
| `SELECTED_CATS_JSON` | `CLOB` | N | - | 활성 Category 배열 JSON (`["IOFF","VT",...]`) |
| `SORT_ORDER` | `NUMBER(10)` | N | `0` | **모듈 내부 DUT 실행 순서** (모듈 단위 결재 승인 시 보존) |
| `REV_NO` | `NUMBER(10)` | N | `1` | **모듈 단위 개별 버전** (모듈 승인 시 소속 DUT 일괄 `+1`) |
| `CREATED_AT` / `UPDATED_AT` | `TIMESTAMP` | N | `SYSTIMESTAMP` | 생성/수정 일시 |
| *(복합 유일 제약)* | `UQ_TP_DUT_KEY` | - | - | **`UNIQUE (REV_ID, MODULE_NAME, DUT_NAME, GRP_NAME, TYPE_CODE, SUBTYPE)`** |

#### 9) `TP_PLAN_ITEM` (구체화된 최종 테스트플랜 — 10만 행+)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `PLAN_ITEM_ID` | `VARCHAR2(128)` | N | - | **PK**, 플랜 항목 ID |
| `REV_ID` | `NUMBER(19)` | N | - | **FK** → `TP_PLAN_REVISION(REV_ID)` `ON DELETE CASCADE` |
| `DUT_ID` | `VARCHAR2(64)` | N | - | **FK** → `TP_DUT(DUT_ID)` `ON DELETE CASCADE` |
| `SEQ_NO` | `NUMBER(10)` | N | - | 테스트 실행 순번 |
| `ITEM_KEY` | `VARCHAR2(256)` | N | - | 측정 항목 복합 키 |
| `MODULE_NAME` / `DUT_NAME` / `GRP_NAME` | `VARCHAR2` | N | - | 비정규화 조회 키 (JOIN 없이 즉시 필터링) |
| `DUT_TYPE` / `SUBTYPE` / `POLARITY` | `VARCHAR2` | N/Y | - | 소자 타입·극성 |
| `MEAS_CODE` / `SDK_ALGORITHM` | `VARCHAR2` | N/Y | - | 측정 Category / SDK 알고리즘명 |
| `OUTPUTS_JSON` / `RESOLVED_VALUES_JSON` / `PARAM_OWNERS_JSON` | `CLOB` | N | - | 최종 계산 완료된 출력·파라미터 JSON (`IS JSON`) |
| `ERR_CNT` | `NUMBER(5)` | N | `0` | 수식/핀/스펙 오류 건수 |
| `ERRS_JSON` / `WARNS_JSON` | `CLOB` | Y | - | 오류/경고 메시지 배열 JSON |
| `CREATED_AT` | `TIMESTAMP` | N | `SYSTIMESTAMP` | 생성 일시 |

#### 10) `TP_CHANGE_LOG` (감사 로그)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `LOG_ID` | `NUMBER(19)` | N | `IDENTITY` | **PK** |
| `ENTITY_TYPE` / `ENTITY_KEY` / `ACTION` | `VARCHAR2` | N | - | 변경 대상·키·액션 |
| `PAYLOAD_JSON` | `CLOB` | Y | - | 변경 상세 페이로드 |
| `CREATED_AT` | `TIMESTAMP` | N | `SYSTIMESTAMP` | 기록 일시 |

---

### 4.4 N단 결재 · ChangeSet · 동시성 락 영역 (4개)

#### 13) `TP_APPROVAL_REQUEST` (결재 요청 헤더)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `REQUEST_ID` | `NUMBER(19)` | N | `IDENTITY` | **PK**, 결재 요청 ID |
| `TITLE` | `VARCHAR2(256)` | N | - | 결재 제목 |
| `REASON` | `VARCHAR2(1000)` | Y | - | 변경 사유 |
| `REQUESTER` | `VARCHAR2(64)` | N | - | 상신자 |
| `PART_ID` | `VARCHAR2(128)` | N | `''` | 대상 `TP_PART_MASTER.PART_ID` (모듈 승인 시 해당 Part의 `REV_ID`에만 반영) |
| `SCOPE` | `VARCHAR2(32)` | N | - | 변경 범위 (`MASTER` / `DUT_SPEC` / `BOTH`) |
| `STATUS` | `VARCHAR2(16)` | N | `'PENDING'` | `CHECK IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELED')` |
| `CURRENT_STEP` / `TOTAL_STEPS` | `NUMBER(5)` | N | `1` | 현재 결재 단계 / 전체 단계 수 (N단) |
| `DIFF_JSON` | `CLOB` | Y | - | 결재 전·후 필드 단위 Diff 요약 JSON |
| `CREATED_AT` / `DECIDED_AT` | `TIMESTAMP` | N/Y | `SYSTIMESTAMP` | 상신 일시 / 최종 처리 일시 |

#### 12) `TP_APPROVAL_STEP` (N단 결재선 단계)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `STEP_ID` | `NUMBER(19)` | N | `IDENTITY` | **PK** |
| `REQUEST_ID` | `NUMBER(19)` | N | - | **FK** → `TP_APPROVAL_REQUEST(REQUEST_ID)` `ON DELETE CASCADE` |
| `STEP_ORDER` | `NUMBER(5)` | N | - | 결재 순번 (`1, 2, ..., N`) |
| `ROLE_LABEL` | `VARCHAR2(64)` | N | - | 결재 유형 (`결재` / `합의`) |
| `APPROVER_NAME` | `VARCHAR2(64)` | N | - | 결재자/합의자 이름 |
| `STATUS` | `VARCHAR2(16)` | N | `'WAITING'` | `CHECK IN ('WAITING', 'PENDING', 'APPROVED', 'REJECTED')` |
| `COMMENT_TXT` | `VARCHAR2(1000)` | Y | - | 승인 의견 또는 반려 사유 (반려 시 필수) |
| `DECIDED_AT` | `TIMESTAMP` | Y | - | 처리 일시 |

#### 13) `TP_APPROVAL_CHANGE` (결재 ChangeSet — 변경 요소만 저장)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `CHANGE_ID` | `NUMBER(19)` | N | `IDENTITY` | **PK** |
| `REQUEST_ID` | `NUMBER(19)` | N | - | **FK** → `TP_APPROVAL_REQUEST(REQUEST_ID)` `ON DELETE CASCADE` |
| `ENTITY_TYPE` | `VARCHAR2(32)` | N | - | `CHECK IN ('type', 'category', 'algorithm', 'module')` |
| `ENTITY_KEY` | `VARCHAR2(256)` | N | - | 요소 식별 키 (`FET`, `IOFF`, 모듈명 `TEG_M01` 등 — DUT는 모듈 단위) |
| `OP_TYPE` | `VARCHAR2(16)` | N | - | `CHECK IN ('ADD', 'MODIFY', 'DELETE')` |
| `BASE_REV` | `NUMBER(10)` | N | `0` | 상신 시점 기준 버전 (낙관적 락 검증 기준) |
| `NEW_REV` | `NUMBER(10)` | N | `0` | 최종 승인 후 반영된 신규 버전 (`BASE_REV + 1`) |
| `BEFORE_JSON` / `AFTER_JSON` | `CLOB` | Y | - | 해당 요소 1건의 변경 전/후 JSON |
| *(복합 유일 제약)* | `UQ_TP_CHG_KEY` | - | - | `UNIQUE (REQUEST_ID, ENTITY_TYPE, ENTITY_KEY)` |

#### 16) `TP_APPROVAL_LOCK` (활성 행/모듈 단위 결재 락)
| 컬럼명 | Oracle 타입 | NULL | 기본값 | 제약 / 설명 |
| :--- | :--- | :-: | :--- | :--- |
| `ENTITY_TYPE` | `VARCHAR2(32)` | N | - | **PK**, `CHECK IN ('type', 'category', 'algorithm', 'module')` |
| `ENTITY_KEY` | `VARCHAR2(256)` | N | - | **PK**, 잠금 대상 키 (모듈 잠금 시 소속 DUT 전체 수정·추가·삭제·순서 변경 차단) |
| `PART_ID` | `VARCHAR2(128)` | N | `''` | **PK**, 기준정보(`type`/`category`/`algorithm`)는 `''`(전역 잠금), `module`은 대상 `PART_ID`(Part별 독립 잠금) |
| `REQUEST_ID` | `NUMBER(19)` | N | - | **FK** → `TP_APPROVAL_REQUEST(REQUEST_ID)` `ON DELETE CASCADE` |
| `LOCKED_BY` | `VARCHAR2(64)` | N | - | 잠금 소유자 (상신자) |
| `LOCKED_AT` | `TIMESTAMP` | N | `SYSTIMESTAMP` | 잠금 시각 |

---

## 5. 동시성 · 무결성 3대 인터락 및 트랜잭션 흐름

```mermaid
sequenceDiagram
    participant U1 as 담당자 A
    participant U2 as 담당자 B
    participant API as Go API 서버
    participant DB as Oracle / SQLite DB

    U1->>API: POST /approvals (FET v1 수정)
    API->>DB: BEGIN TX
    API->>DB: 1) TP_APPROVAL_LOCK PK INSERT (type, FET)
    API->>DB: 2) BASE_REV(1) == TP_TYPE.REV_NO(1) 검증
    API->>DB: 3) 참조 무결성 검증
    API->>DB: INSERT REQUEST / STEP / CHANGE → COMMIT
    API-->>U1: 200 OK (운영본 미변경 · FET 잠금)

    U2->>API: POST /approvals (FET v1 동시 수정)
    API->>DB: TP_APPROVAL_LOCK 충돌 감지
    API-->>U2: 409 Conflict (ENTITY_LOCKED)

    U2->>API: POST /approvals (CAP v1 병렬 수정)
    API->>DB: TP_APPROVAL_LOCK INSERT (type, CAP) → COMMIT
    API-->>U2: 200 OK (서로 다른 요소는 독립 병렬 진행)

    U1->>API: 최종(N차) 승인 POST /approvals/{id}/decide
    API->>DB: BEGIN TX → TP_TYPE 반영 (REV_NO=2) → TP_PLAN_ITEM 재계산 → LOCK DELETE → COMMIT
    API-->>U1: 200 OK (FET v2 확정 · 잠금 해제)
```

| 인터락 | 검증 시점 | 차단 조건 | 응답 코드 |
| :--- | :--- | :--- | :--- |
| **1. 행 단위 잠금** | 결재 상신 시 (`TP_APPROVAL_LOCK` PK) | 동일 `(ENTITY_TYPE, ENTITY_KEY)`가 이미 `PENDING` 결재에 묶여 있음 | `409 ENTITY_LOCKED` |
| **2. 낙관적 버전 체크** | 결재 상신 시 (`BASE_REV`) | 작업 기준 버전과 현재 운영 DB `REV_NO` 불일치 | `409 VERSION_CONFLICT` |
| **3. 참조 무결성** | 결재 상신 시 (Projected State) | 사용 중인 `Type`/`Category`/`Algorithm` 삭제 시도, 또는 미존재 `Type`/`Category` 참조 DUT 상신 | `409 REFERENCED_ENTITY` / `MISSING_DEPENDENCY` |

- **최종 승인 시 적용 순서**: 외래키 위반 방지를 위해 `ADD/MODIFY`는 `algorithm → category → type → dut` 순으로, `DELETE`는 역순(`dut → type → category → algorithm`)으로 단일 트랜잭션 내에서 반영합니다.

---

## 6. 인덱스 설계 (10만 행+ 조회 성능 전략)

| 인덱스명 | 대상 테이블 | 컬럼 구성 | 주요 활용 쿼리 |
| :--- | :--- | :--- | :--- |
| `IDX_TP_DUT_REV_TYPE` | `TP_DUT` | `(REV_ID, TYPE_CODE)` | 좌측 패널 Type별 DUT 필터링 |
| `IDX_TP_DUT_REV_MOD` | `TP_DUT` | `(REV_ID, MODULE_NAME, DUT_NAME)` | 모듈/DUT 검색 및 정렬 |
| `IDX_TP_PLAN_REV_SEQ` | `TP_PLAN_ITEM` | `(REV_ID, SEQ_NO)` | 최종 테스트플랜 순번 페이지네이션 |
| `IDX_TP_PLAN_REV_FILTER` | `TP_PLAN_ITEM` | `(REV_ID, DUT_TYPE, MEAS_CODE, ERR_CNT)` | Type·Category·오류 전용 필터 조회 |
| `IDX_TP_PLAN_DUT` | `TP_PLAN_ITEM` | `(DUT_ID)` | 특정 DUT 변경 시 플랜 항목 재계산 |
| `IDX_TP_PLAN_ITEM_KEY` | `TP_PLAN_ITEM` | `(REV_ID, ITEM_KEY)` | 플랜 항목 키 검색 |
| `IDX_TP_CAT_ALG` | `TP_CATEGORY` | `(ALGORITHM_ID)` | Algorithm별 사용 Category 역참조·삭제 인터락 |
| `IDX_TP_APPR_STATUS` | `TP_APPROVAL_REQUEST` | `(STATUS, CREATED_AT)` | 결재함 상태별 필터 및 최신순 정렬 |
| `IDX_TP_STEP_REQ` | `TP_APPROVAL_STEP` | `(REQUEST_ID, STEP_ORDER)` | 결재선 단계 순서 조회 |
| `IDX_TP_LOCK_REQ` | `TP_APPROVAL_LOCK` | `(REQUEST_ID)` | 승인/반려/취소 시 해당 요청의 락 일괄 해제 |
| `IDX_TP_PART_PROC` | `TP_PART_MASTER` | `(PROCESS_ID, IS_BASE, PART_CODE)` | 공법별 기본 및 파생 Part Master 목록 조회 |
| `IDX_TP_PART_REV` | `TP_PART_MASTER` | `(REV_ID)` | Part Master ↔ Test Plan 리비전 역참조 |

---

## 7. Oracle 양산 이관 시 체크리스트

1. **DDL 실행**: [`server/schema_oracle.sql`](../server/schema_oracle.sql)을 Oracle 스키마에 그대로 실행 (Oracle 19c+ `IS JSON`, `GENERATED BY DEFAULT AS IDENTITY` 호환)
2. **동시성 트랜잭션**: Go 백엔드의 Oracle 드라이버(`godror` 또는 `go-ora`) 전환 시 `TP_APPROVAL_LOCK` PK `INSERT`에서 `ORA-00001` 발생 시 `409 ENTITY_LOCKED`로 매핑
3. **대용량 파티셔닝(선택)**: `TP_PLAN_ITEM`이 수백만 행 이상으로 커질 경우 `REV_ID` 기준 List/Hash 파티셔닝 적용 권장
