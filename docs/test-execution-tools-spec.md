# Test Execution Tools - Implementation Specification

## Overview

This document specifies the MCP tools needed to support manual test execution workflows in Azure DevOps. These tools enable:

1. Getting test points for a suite (what to execute)
2. Creating test runs (starting execution)
3. Updating test results (recording pass/fail)
4. Attaching evidence files
5. Completing test runs

## SDK Methods Available

All methods are available in `azure-devops-node-api` v15.1.1 via `connection.getTestApi()`:

| Category             | Method                                  | Purpose                                                        |
| -------------------- | --------------------------------------- | -------------------------------------------------------------- |
| **Test Points**      | `getPoints()`                           | Get test points for a suite                                    |
| **Test Runs**        | `createTestRun()`                       | Create a new test run                                          |
|                      | `getTestRunById()`                      | Get run details                                                |
|                      | `updateTestRun()`                       | Update/complete a run                                          |
|                      | `getTestRuns()`                         | List runs for a plan                                           |
| **Test Results**     | `addTestResultsToTestRun()`             | Add results to a run                                           |
|                      | `updateTestResults()`                   | Update result outcomes (incl. step-level via iterationDetails) |
|                      | `getTestResults()`                      | Get results in a run                                           |
| **Iterations/Steps** | `getTestIterations()`                   | Get iterations with step results                               |
|                      | `getTestIteration()`                    | Get single iteration with action results                       |
| **Attachments**      | `createTestResultAttachment()`          | Attach file to result                                          |
|                      | `createTestRunAttachment()`             | Attach file to run                                             |
|                      | `createTestIterationResultAttachment()` | Attach file to specific step                                   |
|                      | `getTestResultAttachments()`            | List result attachments                                        |

## ADO Test Hierarchy

```
Test Run
└── Test Result (per test case)
    └── Iteration (execution attempt, usually 1 for manual)
        └── Action Results (per test step)
            ├── actionPath: "00000002" (hex step ID)
            ├── stepIdentifier: "1" or "2;1" (for shared steps)
            ├── outcome: "Passed" | "Failed" | etc.
            ├── comment: "Step-level comment"
            └── errorMessage: "Why it failed"
```

---

## New MCP Tools to Implement

### 1. `testplan_get_test_points`

**Purpose**: Get test points for a suite. Test points represent the intersection of test case + configuration, and are needed to create test runs.

**SDK Method**: `getPoints(project, planId, suiteId, witFields?, configurationId?, testCaseId?, testPointIds?, includePointDetails?, skip?, top?)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  planId: z.number().describe("Test plan ID"),
  suiteId: z.number().describe("Test suite ID"),
  testCaseId: z.string().optional().describe("Filter by test case ID"),
  configurationId: z.string().optional().describe("Filter by configuration ID"),
  includePointDetails: z.boolean().default(true).describe("Include full point details"),
  skip: z.number().optional().describe("Number of points to skip"),
  top: z.number().optional().describe("Max points to return")
}
```

**Response**: Array of TestPoint objects containing:

- `id` - Test point ID (needed for creating runs)
- `testCase` - Reference to test case (id, name)
- `configuration` - Test configuration
- `lastTestRun` - Last run reference (id, name)
- `lastResult` - Last result (outcome)
- `outcome` - Current outcome status

---

### 2. `testplan_create_test_run`

**Purpose**: Create a new test run for executing test points. This is what happens when you click "Run for web application" in ADO.

**SDK Method**: `createTestRun(testRun: RunCreateModel, project: string)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  name: z.string().describe("Test run name"),
  planId: z.number().describe("Test plan ID"),
  pointIds: z.array(z.number()).describe("Array of test point IDs to include in run"),
  comment: z.string().optional().describe("Run comment"),
  automated: z.boolean().default(false).describe("Is this an automated run"),
  iteration: z.string().optional().describe("Iteration path"),
  state: z.enum(["NotStarted", "InProgress", "Waiting"]).default("InProgress").describe("Initial run state")
}
```

**Response**: TestRun object containing:

- `id` - Run ID (critical - store this!)
- `name` - Run name
- `url` - API URL
- `webAccessUrl` - Portal URL (for linking)
- `state` - Current state
- `totalTests` - Number of tests

---

### 3. `testplan_get_test_run`

**Purpose**: Get details of a test run by ID.

**SDK Method**: `getTestRunById(project: string, runId: number, includeDetails?: boolean)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  runId: z.number().describe("Test run ID"),
  includeDetails: z.boolean().default(true).describe("Include run statistics and details")
}
```

**Response**: TestRun object with full details.

---

### 4. `testplan_update_test_run`

**Purpose**: Update a test run (e.g., complete it, add comment).

**SDK Method**: `updateTestRun(runUpdateModel: RunUpdateModel, project: string, runId: number)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  runId: z.number().describe("Test run ID"),
  state: z.enum(["NotStarted", "InProgress", "Completed", "Aborted", "Waiting"]).optional().describe("New run state"),
  comment: z.string().optional().describe("Run comment"),
  name: z.string().optional().describe("Update run name"),
  errorMessage: z.string().optional().describe("Error message if run failed")
}
```

**Response**: Updated TestRun object.

---

### 5. `testplan_get_test_results`

**Purpose**: Get test results for a run.

**SDK Method**: `getTestResults(project: string, runId: number, detailsToInclude?, skip?, top?, outcomes?)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  runId: z.number().describe("Test run ID"),
  detailsToInclude: z.enum(["None", "Iterations", "WorkItems", "SubResults"]).optional().describe("Details to include"),
  outcomes: z.array(z.enum(["Passed", "Failed", "Blocked", "NotExecuted", "Inconclusive"])).optional().describe("Filter by outcomes"),
  skip: z.number().optional().describe("Number to skip"),
  top: z.number().optional().describe("Max to return")
}
```

**Response**: Array of TestCaseResult objects.

---

### 6. `testplan_update_test_results`

**Purpose**: Update test results (set outcome, add comments).

**SDK Method**: `updateTestResults(results: TestCaseResult[], project: string, runId: number)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  runId: z.number().describe("Test run ID"),
  results: z.array(z.object({
    id: z.number().describe("Test result ID"),
    outcome: z.enum(["Passed", "Failed", "Blocked", "NotExecuted", "Inconclusive", "Timeout", "Aborted", "None"]).describe("Test outcome"),
    state: z.enum(["Pending", "Queued", "InProgress", "Paused", "Completed"]).optional().describe("Result state"),
    comment: z.string().optional().describe("Result comment (max 1000 chars)"),
    errorMessage: z.string().optional().describe("Error message if failed"),
    failureType: z.enum(["Known Issue", "New Issue", "Regression", "Unknown", "None"]).optional().describe("Failure classification")
  })).describe("Array of results to update")
}
```

**Response**: Array of updated TestCaseResult objects.

---

### 7. `testplan_create_test_result_attachment`

**Purpose**: Attach evidence file (e.g., evidence.docx) to a test result.

**SDK Method**: `createTestResultAttachment(attachmentRequestModel, project, runId, testCaseResultId)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  runId: z.number().describe("Test run ID"),
  testCaseResultId: z.number().describe("Test case result ID"),
  fileName: z.string().describe("Name of the attachment file"),
  stream: z.string().describe("Base64 encoded file content"),
  comment: z.string().optional().describe("Attachment comment"),
  attachmentType: z.enum(["GeneralAttachment", "ConsoleLog", "Screenshot"]).default("GeneralAttachment").describe("Type of attachment")
}
```

**Response**: TestAttachmentReference with:

- `id` - Attachment ID
- `url` - Download URL

---

### 8. `testplan_create_test_run_attachment`

**Purpose**: Attach file to the overall test run (not specific result).

**SDK Method**: `createTestRunAttachment(attachmentRequestModel, project, runId)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  runId: z.number().describe("Test run ID"),
  fileName: z.string().describe("Name of the attachment file"),
  stream: z.string().describe("Base64 encoded file content"),
  comment: z.string().optional().describe("Attachment comment"),
  attachmentType: z.enum(["GeneralAttachment", "ConsoleLog"]).default("GeneralAttachment").describe("Type of attachment")
}
```

**Response**: TestAttachmentReference.

---

### 9. `testplan_list_test_runs`

**Purpose**: List test runs for a plan.

**SDK Method**: `getTestRuns(project, buildUri?, owner?, tmiRunId?, planId?, includeRunDetails?, automated?, skip?, top?)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  planId: z.number().optional().describe("Filter by test plan ID"),
  automated: z.boolean().optional().describe("Filter by automated/manual"),
  includeRunDetails: z.boolean().default(true).describe("Include full run details"),
  skip: z.number().optional().describe("Number to skip"),
  top: z.number().default(100).describe("Max to return")
}
```

**Response**: Array of TestRun objects.

---

## Step-Level Tools (Iterations & Action Results)

### 10. `testplan_get_test_iterations`

**Purpose**: Get test iterations for a result, including step-by-step action results.

**SDK Method**: `getTestIterations(project: string, runId: number, testCaseResultId: number, includeActionResults?: boolean)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  runId: z.number().describe("Test run ID"),
  testCaseResultId: z.number().describe("Test case result ID"),
  includeActionResults: z.boolean().default(true).describe("Include step-by-step action results")
}
```

**Response**: Array of `TestIterationDetailsModel`:

```typescript
{
  id: number;                    // Iteration ID (usually 1 for manual tests)
  outcome: string;               // Overall iteration outcome
  comment?: string;              // Iteration comment
  errorMessage?: string;         // Error message
  startedDate?: Date;
  completedDate?: Date;
  actionResults?: [{             // Step-by-step results
    actionPath: string;          // Hex path "00000002"
    stepIdentifier: string;      // "1" or "2;1" for shared steps
    outcome: string;             // "Passed", "Failed", etc.
    comment?: string;            // Step comment
    errorMessage?: string;       // Step error
    startedDate?: Date;
    completedDate?: Date;
  }];
  attachments?: [];              // Step attachments
  parameters?: [];               // Test parameters
}
```

---

### 11. `testplan_update_test_step_results`

**Purpose**: Update individual test step outcomes with comments. This is done via `updateTestResults` with `iterationDetails`.

**SDK Method**: `updateTestResults(results: TestCaseResult[], project: string, runId: number)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  runId: z.number().describe("Test run ID"),
  testCaseResultId: z.number().describe("Test case result ID"),
  iterationId: z.number().default(1).describe("Iteration ID (usually 1 for manual)"),
  stepResults: z.array(z.object({
    actionPath: z.string().describe("Hex step path (e.g., '00000002' for step 1)"),
    stepIdentifier: z.string().describe("Step ID (e.g., '1' or '2;1' for shared)"),
    outcome: z.enum(["Passed", "Failed", "Blocked", "NotExecuted", "Inconclusive", "None"]).describe("Step outcome"),
    comment: z.string().optional().describe("Step comment"),
    errorMessage: z.string().optional().describe("Error message for failed step")
  })).describe("Array of step results to update")
}
```

**Request Body Structure** (what we build internally):

```json
[
  {
    "id": 100000,
    "iterationDetails": [
      {
        "id": 1,
        "actionResults": [
          {
            "actionPath": "00000002",
            "stepIdentifier": "1",
            "outcome": "Passed",
            "comment": "Verified UDA config exists"
          },
          {
            "actionPath": "00000003",
            "stepIdentifier": "2",
            "outcome": "Failed",
            "comment": "Item not found",
            "errorMessage": "Item 12345678 does not exist in system"
          }
        ]
      }
    ]
  }
]
```

**Note on actionPath**: The actionPath is hexadecimal. Step 1 = "00000002", Step 2 = "00000003", etc. (internal IDs start at 2).

---

### 12. `testplan_create_step_attachment`

**Purpose**: Attach a screenshot or file to a specific test step.

**SDK Method**: `createTestIterationResultAttachment(attachmentRequestModel, project, runId, testCaseResultId, iterationId, actionPath?)`

**Parameters**:

```typescript
{
  project: z.string().describe("Project ID or name"),
  runId: z.number().describe("Test run ID"),
  testCaseResultId: z.number().describe("Test case result ID"),
  iterationId: z.number().default(1).describe("Iteration ID"),
  actionPath: z.string().optional().describe("Hex step path to attach to specific step"),
  fileName: z.string().describe("Attachment filename"),
  stream: z.string().describe("Base64 encoded file content"),
  comment: z.string().optional().describe("Attachment comment")
}
```

**Response**: TestAttachmentReference with attachment ID and URL.

---

## Workflow Integration

### Typical Manual Test Execution Flow (Test-Case Level)

```
1. Get Test Points
   testplan_get_test_points(project, planId, suiteId)
   → Returns test point IDs for test cases in suite

2. Create Test Run
   testplan_create_test_run(project, "TC-1135927 ST Run", planId, [pointId])
   → Returns runId, webAccessUrl (save these!)

3. Get Results (to find result IDs)
   testplan_get_test_results(project, runId)
   → Returns result IDs for each test point

4. Execute Steps (manual) & Capture Screenshots

5. Update Result with Outcome
   testplan_update_test_results(project, runId, [{
     id: resultId,
     outcome: "Passed",
     comment: "All steps verified successfully"
   }])

6. Attach Evidence
   testplan_create_test_result_attachment(project, runId, resultId, "evidence.docx", base64Content)

7. Complete Run
   testplan_update_test_run(project, runId, { state: "Completed" })
```

### Step-by-Step Execution Flow (Granular)

```
1-3. Same as above (get points, create run, get results)

4. Get Current Step Status
   testplan_get_test_iterations(project, runId, resultId, includeActionResults: true)
   → Returns iterations with actionResults showing all steps

5. For each step executed:
   a. Execute step manually
   b. Capture screenshot
   c. Update step result:
      testplan_update_test_step_results(project, runId, resultId, {
        iterationId: 1,
        stepResults: [{
          actionPath: "00000002",
          stepIdentifier: "1",
          outcome: "Passed",
          comment: "UDA config verified in NB_SYSTEM_PARAMETERS"
        }]
      })
   d. Attach step screenshot (optional):
      testplan_create_step_attachment(project, runId, resultId, 1, "00000002", "step-01.png", base64)

6. When all steps complete, update overall result:
   testplan_update_test_results(project, runId, [{
     id: resultId,
     outcome: "Passed",  // or "Failed" if any step failed
     state: "Completed"
   }])

7. Attach final evidence document
   testplan_create_test_result_attachment(project, runId, resultId, "evidence.docx", base64)

8. Complete Run
   testplan_update_test_run(project, runId, { state: "Completed" })
```

---

## Implementation Notes

### File Location

Add to: `src/tools/test-plans.ts`

### Tool Constants to Add

```typescript
const Test_Plan_Tools = {
  // ... existing tools ...

  // Test Points
  get_test_points: "testplan_get_test_points",

  // Test Runs
  create_test_run: "testplan_create_test_run",
  get_test_run: "testplan_get_test_run",
  update_test_run: "testplan_update_test_run",
  list_test_runs: "testplan_list_test_runs",

  // Test Results (case-level)
  get_test_results: "testplan_get_test_results",
  update_test_results: "testplan_update_test_results",

  // Iterations & Steps
  get_test_iterations: "testplan_get_test_iterations",
  update_test_step_results: "testplan_update_test_step_results",

  // Attachments
  create_result_attachment: "testplan_create_test_result_attachment",
  create_run_attachment: "testplan_create_test_run_attachment",
  create_step_attachment: "testplan_create_step_attachment",
};
```

### Key Interfaces (from TestInterfaces)

```typescript
import {
  RunCreateModel,
  RunUpdateModel,
  TestRun,
  TestPoint,
  TestCaseResult,
  TestAttachmentRequestModel,
  TestAttachmentReference,
  TestOutcome,
  ResultDetails,
  TestIterationDetailsModel,
  TestActionResultModel,
} from "azure-devops-node-api/interfaces/TestInterfaces.js";
```

### Error Handling Pattern

```typescript
try {
  const connection = await connectionProvider();
  const testApi = await connection.getTestApi();
  // ... operation ...
  return {
    content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
  };
} catch (error) {
  const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
  return {
    content: [{ type: "text", text: `Error [operation]: ${errorMessage}` }],
    isError: true,
  };
}
```

---

## Priority Order for Implementation

### Phase 1: Core Execution (MVP)

1. **testplan_get_test_points** - Must have to know what to execute
2. **testplan_create_test_run** - Must have to start execution
3. **testplan_get_test_results** - Must have to get result IDs
4. **testplan_update_test_results** - Must have to record outcomes
5. **testplan_create_test_result_attachment** - Must have to attach evidence
6. **testplan_update_test_run** - Must have to complete run

### Phase 2: Step-Level Control

7. **testplan_get_test_iterations** - Get step-by-step status
8. **testplan_update_test_step_results** - Update individual step outcomes
9. **testplan_create_step_attachment** - Attach screenshots to steps

### Phase 3: Nice to Have

10. **testplan_get_test_run** - Status checks
11. **testplan_list_test_runs** - Discovery
12. **testplan_create_test_run_attachment** - Run-level attachments

---

## Summary: 12 New Tools

| #   | Tool                                     | Category    | Priority    |
| --- | ---------------------------------------- | ----------- | ----------- |
| 1   | `testplan_get_test_points`               | Points      | **Phase 1** |
| 2   | `testplan_create_test_run`               | Runs        | **Phase 1** |
| 3   | `testplan_get_test_results`              | Results     | **Phase 1** |
| 4   | `testplan_update_test_results`           | Results     | **Phase 1** |
| 5   | `testplan_create_test_result_attachment` | Attachments | **Phase 1** |
| 6   | `testplan_update_test_run`               | Runs        | **Phase 1** |
| 7   | `testplan_get_test_iterations`           | Steps       | Phase 2     |
| 8   | `testplan_update_test_step_results`      | Steps       | Phase 2     |
| 9   | `testplan_create_step_attachment`        | Steps       | Phase 2     |
| 10  | `testplan_get_test_run`                  | Runs        | Phase 3     |
| 11  | `testplan_list_test_runs`                | Runs        | Phase 3     |
| 12  | `testplan_create_test_run_attachment`    | Attachments | Phase 3     |

---

## References

- [Azure DevOps Test Runs API](https://learn.microsoft.com/en-us/rest/api/azure/devops/test/runs)
- [Azure DevOps Test Results API](https://learn.microsoft.com/en-us/rest/api/azure/devops/test/results/update)
- [Azure DevOps Test Attachments API](https://learn.microsoft.com/en-us/rest/api/azure/devops/test/attachments/create-test-result-attachment)
- [Azure DevOps Iterations API](https://learn.microsoft.com/en-us/rest/api/azure/devops/test/iterations/list)
- [Azure DevOps Action Results API](https://learn.microsoft.com/en-us/rest/api/azure/devops/test/action-results/list)
