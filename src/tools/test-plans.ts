// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebApi } from "azure-devops-node-api";
import * as fs from "fs";
import * as path from "path";
import { SuiteExpand, TestPlanCreateParams, TestSuiteCreateParams, TestSuiteType } from "azure-devops-node-api/interfaces/TestPlanInterfaces.js";
import { RunCreateModel, RunUpdateModel, TestCaseResult, TestAttachmentRequestModel } from "azure-devops-node-api/interfaces/TestInterfaces.js";
import { z } from "zod";
import { apiVersion } from "../utils.js";

const Test_Plan_Tools = {
  create_test_plan: "testplan_create_test_plan",
  create_test_case: "testplan_create_test_case",
  update_test_case_steps: "testplan_update_test_case_steps",
  add_test_cases_to_suite: "testplan_add_test_cases_to_suite",
  test_results_from_build_id: "testplan_show_test_results_from_build_id",
  list_test_cases: "testplan_list_test_cases",
  list_test_plans: "testplan_list_test_plans",
  list_test_suites: "testplan_list_test_suites",
  create_test_suite: "testplan_create_test_suite",

  // Test Execution Tools - Phase 1 (Core)
  get_test_points: "testplan_get_test_points",
  create_test_run: "testplan_create_test_run",
  get_test_results: "testplan_get_test_results",
  update_test_results: "testplan_update_test_results",
  create_test_result_attachment: "testplan_create_test_result_attachment",
  update_test_run: "testplan_update_test_run",

  // Test Execution Tools - Phase 2 (Step-Level)
  get_test_iterations: "testplan_get_test_iterations",
  update_test_step_results: "testplan_update_test_step_results",
  create_step_attachment: "testplan_create_step_attachment",

  // Test Execution Tools - Phase 3 (Nice to Have)
  get_test_run: "testplan_get_test_run",
  list_test_runs: "testplan_list_test_runs",
  create_test_run_attachment: "testplan_create_test_run_attachment",
};

function configureTestPlanTools(server: McpServer, tokenProvider: () => Promise<string>, connectionProvider: () => Promise<WebApi>, userAgentProvider?: () => string) {
  server.tool(
    Test_Plan_Tools.list_test_plans,
    "Retrieve a paginated list of test plans from an Azure DevOps project. Allows filtering for active plans and toggling detailed information.",
    {
      project: z.string().describe("The unique identifier (ID or name) of the Azure DevOps project."),
      filterActivePlans: z.boolean().default(true).describe("Filter to include only active test plans. Defaults to true."),
      includePlanDetails: z.boolean().default(false).describe("Include detailed information about each test plan."),
      continuationToken: z.string().optional().describe("Token to continue fetching test plans from a previous request."),
    },
    async ({ project, filterActivePlans, includePlanDetails, continuationToken }) => {
      try {
        const connection = await connectionProvider();
        const accessToken = await tokenProvider();
        const params = new URLSearchParams({ "api-version": apiVersion });
        if (filterActivePlans) params.append("filterActivePlans", "true");
        if (includePlanDetails) params.append("includePlanDetails", "true");
        if (continuationToken) params.append("continuationToken", continuationToken);
        const url = `${connection.serverUrl}/${encodeURIComponent(project)}/_apis/testplan/Plans?${params.toString()}`;
        const headers: Record<string, string> = {
          Authorization: `Bearer ${accessToken}`,
        };

        const userAgent = userAgentProvider?.();
        if (userAgent) {
          headers["User-Agent"] = userAgent;
        }

        const response = await fetch(url, {
          method: "GET",
          headers,
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to list test plans (${response.status}): ${errorText}`);
        }

        const body = await response.json();
        const testPlans = body.value ?? [];
        const nextToken = response.headers.get("x-ms-continuationtoken") ?? undefined;

        const result: { testPlans: typeof testPlans; continuationToken?: string } = {
          testPlans: testPlans,
        };
        if (nextToken) {
          result.continuationToken = nextToken;
        }

        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error listing test plans: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  server.tool(
    Test_Plan_Tools.create_test_plan,
    "Creates a new test plan in the project.",
    {
      project: z.string().describe("The unique identifier (ID or name) of the Azure DevOps project where the test plan will be created."),
      name: z.string().describe("The name of the test plan to be created."),
      iteration: z.string().describe("The iteration path for the test plan"),
      description: z.string().optional().describe("The description of the test plan"),
      startDate: z.string().optional().describe("The start date of the test plan"),
      endDate: z.string().optional().describe("The end date of the test plan"),
      areaPath: z.string().optional().describe("The area path for the test plan"),
    },
    async ({ project, name, iteration, description, startDate, endDate, areaPath }) => {
      try {
        const connection = await connectionProvider();
        const testPlanApi = await connection.getTestPlanApi();

        const testPlanToCreate: TestPlanCreateParams = {
          name,
          iteration,
          description,
          startDate: startDate ? new Date(startDate) : undefined,
          endDate: endDate ? new Date(endDate) : undefined,
          areaPath,
        };

        const createdTestPlan = await testPlanApi.createTestPlan(testPlanToCreate, project);

        return {
          content: [{ type: "text", text: JSON.stringify(createdTestPlan, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error creating test plan: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  server.tool(
    Test_Plan_Tools.create_test_suite,
    "Creates a new test suite in a test plan. Supports static, requirement-based, and query-based suite types.",
    {
      project: z.string().describe("Project ID or project name"),
      planId: z.coerce.number().min(1).describe("ID of the test plan that contains the suites"),
      parentSuiteId: z.coerce.number().min(1).describe("ID of the parent suite under which the new suite will be created, if not given by user this can be id of a root suite of the test plan"),
      name: z
        .string()
        .optional()
        .describe("Name of the test suite. Required for static and query-based suites. For requirement-based suites, the name is automatically derived from the linked requirement if not provided."),
      suiteType: z
        .enum(["static", "requirement", "query"])
        .default("static")
        .describe(
          "Type of test suite to create: 'static' (default) for manually managed test cases, 'requirement' for suites linked to a work item (e.g., User Story), or 'query' for suites populated by a work item query."
        ),
      requirementId: z
        .number()
        .optional()
        .describe(
          "The work item ID of the requirement (e.g., User Story, Feature) to link. Required when suiteType is 'requirement'. The suite will automatically include test cases linked to this requirement."
        ),
      queryString: z.string().optional().describe("The work item query string for query-based suites. Required when suiteType is 'query'."),
    },
    async ({ project, planId, parentSuiteId, name, suiteType, requirementId, queryString }) => {
      // Validate required fields based on suite type
      if (suiteType === "requirement" && !requirementId) {
        return {
          content: [{ type: "text", text: "Error: requirementId is required when suiteType is 'requirement'" }],
          isError: true,
        };
      }
      if (suiteType === "query" && !queryString) {
        return {
          content: [{ type: "text", text: "Error: queryString is required when suiteType is 'query'" }],
          isError: true,
        };
      }
      if (suiteType === "static" && !name) {
        return {
          content: [{ type: "text", text: "Error: name is required when suiteType is 'static'" }],
          isError: true,
        };
      }

      const maxRetries = 5;
      const baseDelay = 500; // milliseconds

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          const connection = await connectionProvider();
          const testPlanApi = await connection.getTestPlanApi();

          // Map suite type string to API enum value
          // API values: 1 = DynamicTestSuite (query), 2 = StaticTestSuite, 3 = RequirementTestSuite
          const suiteTypeMap: Record<string, TestSuiteType> = {
            query: TestSuiteType.DynamicTestSuite,
            static: TestSuiteType.StaticTestSuite,
            requirement: TestSuiteType.RequirementTestSuite,
          };

          const testSuiteToCreate: TestSuiteCreateParams = {
            name: name || "",
            parentSuite: {
              id: parentSuiteId,
              name: "",
            },
            suiteType: suiteTypeMap[suiteType],
            requirementId: suiteType === "requirement" ? requirementId : undefined,
          };

          // Add queryString for query-based suites
          if (suiteType === "query" && queryString) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (testSuiteToCreate as any).queryString = queryString;
          }

          const createdTestSuite = await testPlanApi.createTestSuite(testSuiteToCreate, project, planId);

          return {
            content: [{ type: "text", text: JSON.stringify(createdTestSuite, null, 2) }],
          };
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";

          // Check if it's a concurrency conflict error
          const isConcurrencyError = errorMessage.includes("TF26071") || errorMessage.includes("got update") || errorMessage.includes("changed by someone else");

          // If it's a concurrency error and we have retries left, wait and retry
          if (isConcurrencyError && attempt < maxRetries) {
            const delay = baseDelay * Math.pow(2, attempt) + Math.random() * 200; // Exponential backoff with jitter
            await new Promise((resolve) => setTimeout(resolve, delay));
            continue; // Retry
          }

          // If not a concurrency error or out of retries, return error
          return {
            content: [{ type: "text", text: `Error creating test suite: ${errorMessage}` }],
            isError: true,
          };
        }
      }

      // This should never be reached, but TypeScript requires a return value
      return {
        content: [{ type: "text", text: "Error creating test suite: Maximum retries exceeded" }],
        isError: true,
      };
    }
  );

  server.tool(
    Test_Plan_Tools.add_test_cases_to_suite,
    "Adds existing test cases to a test suite.",
    {
      project: z.string().describe("The unique identifier (ID or name) of the Azure DevOps project."),
      planId: z.coerce.number().min(1).describe("The ID of the test plan."),
      suiteId: z.coerce.number().min(1).describe("The ID of the test suite."),
      testCaseIds: z.string().or(z.array(z.string())).describe("The ID(s) of the test case(s) to add. "),
    },
    async ({ project, planId, suiteId, testCaseIds }) => {
      try {
        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        // If testCaseIds is an array, convert it to comma-separated string
        const testCaseIdsString = Array.isArray(testCaseIds) ? testCaseIds.join(",") : testCaseIds;

        const addedTestCases = await testApi.addTestCasesToSuite(project, planId, suiteId, testCaseIdsString);

        return {
          content: [{ type: "text", text: JSON.stringify(addedTestCases, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error adding test cases to suite: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  server.tool(
    Test_Plan_Tools.create_test_case,
    "Creates a new test case work item.",
    {
      project: z.string().describe("The unique identifier (ID or name) of the Azure DevOps project."),
      title: z.string().describe("The title of the test case."),
      steps: z
        .string()
        .optional()
        .describe(
          "The steps to reproduce the test case. Make sure to format each step as '1. Step one|Expected result one\n2. Step two|Expected result two. USE '|' as the delimiter between step and expected result. DO NOT use '|' in the description of the step or expected result."
        ),
      priority: z.coerce.number().optional().describe("The priority of the test case."),
      areaPath: z.string().optional().describe("The area path for the test case."),
      iterationPath: z.string().optional().describe("The iteration path for the test case."),
      testsWorkItemId: z.coerce.number().min(1).optional().describe("Optional work item id that will be set as a Microsoft.VSTS.Common.TestedBy-Reverse link to the test case."),
    },
    async ({ project, title, steps, priority, areaPath, iterationPath, testsWorkItemId }) => {
      try {
        const connection = await connectionProvider();
        const witClient = await connection.getWorkItemTrackingApi();

        let stepsXml;
        if (steps) {
          stepsXml = convertStepsToXml(steps);
        }

        // Create JSON patch document for work item
        const patchDocument = [];

        patchDocument.push({
          op: "add",
          path: "/fields/System.Title",
          value: title,
        });

        if (testsWorkItemId) {
          patchDocument.push({
            op: "add",
            path: "/relations/-",
            value: {
              rel: "Microsoft.VSTS.Common.TestedBy-Reverse",
              url: `${connection.serverUrl}/${project}/_apis/wit/workItems/${testsWorkItemId}`,
            },
          });
        }

        if (stepsXml) {
          patchDocument.push({
            op: "add",
            path: "/fields/Microsoft.VSTS.TCM.Steps",
            value: stepsXml,
          });
        }

        if (priority) {
          patchDocument.push({
            op: "add",
            path: "/fields/Microsoft.VSTS.Common.Priority",
            value: priority,
          });
        }

        if (areaPath) {
          patchDocument.push({
            op: "add",
            path: "/fields/System.AreaPath",
            value: areaPath,
          });
        }

        if (iterationPath) {
          patchDocument.push({
            op: "add",
            path: "/fields/System.IterationPath",
            value: iterationPath,
          });
        }

        const workItem = await witClient.createWorkItem({}, patchDocument, project, "Test Case");

        return {
          content: [{ type: "text", text: JSON.stringify(workItem, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error creating test case: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  server.tool(
    Test_Plan_Tools.update_test_case_steps,
    "Update an existing test case work item.",
    {
      id: z.coerce.number().min(1).describe("The ID of the test case work item to update."),
      steps: z
        .string()
        .describe(
          "The steps to reproduce the test case. Make sure to format each step as '1. Step one|Expected result one\n2. Step two|Expected result two. USE '|' as the delimiter between step and expected result. DO NOT use '|' in the description of the step or expected result."
        ),
    },
    async ({ id, steps }) => {
      try {
        const connection = await connectionProvider();
        const witClient = await connection.getWorkItemTrackingApi();

        let stepsXml;
        if (steps) {
          stepsXml = convertStepsToXml(steps);
        }

        // Create JSON patch document for work item
        const patchDocument = [];

        if (stepsXml) {
          patchDocument.push({
            op: "add",
            path: "/fields/Microsoft.VSTS.TCM.Steps",
            value: stepsXml,
          });
        }

        const workItem = await witClient.updateWorkItem({}, patchDocument, id);

        return {
          content: [{ type: "text", text: JSON.stringify(workItem, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error updating test case steps: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  server.tool(
    Test_Plan_Tools.list_test_cases,
    "Gets a list of test cases in the test plan.",
    {
      project: z.string().describe("The unique identifier (ID or name) of the Azure DevOps project."),
      planid: z.coerce.number().min(1).describe("The ID of the test plan."),
      suiteid: z.coerce.number().min(1).describe("The ID of the test suite."),
      continuationToken: z.string().optional().describe("Token to continue fetching test cases from a previous request."),
    },
    async ({ project, planid, suiteid, continuationToken }) => {
      try {
        const connection = await connectionProvider();
        const accessToken = await tokenProvider();
        const params = new URLSearchParams({ "api-version": "7.2-preview.3" });
        if (continuationToken) params.append("continuationToken", continuationToken);
        const url = `${connection.serverUrl}/${encodeURIComponent(project)}/_apis/testplan/Plans/${planid}/Suites/${suiteid}/TestCase?${params.toString()}`;
        const headers: Record<string, string> = {
          Authorization: `Bearer ${accessToken}`,
        };

        const userAgent = userAgentProvider?.();
        if (userAgent) {
          headers["User-Agent"] = userAgent;
        }

        const response = await fetch(url, {
          method: "GET",
          headers,
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to list test cases (${response.status}): ${errorText}`);
        }

        const body = await response.json();
        const testcases = body.value ?? [];
        const nextToken = response.headers.get("x-ms-continuationtoken") ?? undefined;

        const result: { testCases: typeof testcases; continuationToken?: string } = {
          testCases: testcases,
        };
        if (nextToken) {
          result.continuationToken = nextToken;
        }

        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error listing test cases: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  server.tool(
    Test_Plan_Tools.test_results_from_build_id,
    "Gets a list of test results for a given project and build ID. Can filter by test outcome (e.g. Failed, Passed, Aborted). Returns test case titles, error messages, stack traces, and outcomes. Efficiently handles builds with large numbers of test runs.",
    {
      project: z.string().describe("The unique identifier (ID or name) of the Azure DevOps project."),
      buildid: z.coerce.number().min(1).describe("The ID of the build."),
      outcomes: z.array(z.string()).optional().describe("Filter results by test outcome, e.g. ['Failed', 'Passed', 'Aborted']."),
    },
    async ({ project, buildid, outcomes }) => {
      try {
        const connection = await connectionProvider();
        const testResultsApi = await connection.getTestResultsApi();

        // Build filter expression for outcomes if specified
        const outcomeFilter = outcomes?.map((o) => `Outcome eq '${o}'`).join(" or ");

        // Fetch test result details for the build in a single API call
        // This is more efficient than getTestRuns + getTestResults per run,
        // especially for builds with many test runs (e.g., cloud testing with one run per test case)
        const testResultDetails = await testResultsApi.getTestResultDetailsForBuild(
          project,
          buildid,
          undefined, // publishContext
          undefined, // groupBy
          outcomeFilter, // filter by outcome
          undefined, // orderby
          true // shouldIncludeResults - get individual test results, not just aggregates
        );

        // Extract individual test results from the grouped response
        const allResults: any[] = [];
        if (testResultDetails.resultsForGroup) {
          for (const group of testResultDetails.resultsForGroup) {
            if (group.results) {
              allResults.push(...group.results);
            }
          }
        }

        // Format results to extract useful fields
        const formattedResults = allResults.map((r) => ({
          id: r.id,
          testCaseTitle: r.testCaseTitle,
          outcome: r.outcome,
          errorMessage: r.errorMessage,
          stackTrace: r.stackTrace,
          automatedTestName: r.automatedTestName,
          automatedTestStorage: r.automatedTestStorage,
          durationInMs: r.durationInMs,
          runId: r.testRun?.id,
        }));

        return {
          content: [{ type: "text", text: JSON.stringify(formattedResults, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error fetching test results: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  server.tool(
    Test_Plan_Tools.list_test_suites,
    "Retrieve a paginated list of test suites from an Azure DevOps project and Test Plan Id.",
    {
      project: z.string().describe("The unique identifier (ID or name) of the Azure DevOps project."),
      planId: z.coerce.number().min(1).describe("The ID of the test plan."),
      continuationToken: z.string().optional().describe("Token to continue fetching test plans from a previous request."),
    },
    async ({ project, planId, continuationToken }) => {
      try {
        const connection = await connectionProvider();
        const accessToken = await tokenProvider();
        const params = new URLSearchParams({ "api-version": apiVersion, "expand": "children" });
        if (continuationToken) params.append("continuationToken", continuationToken);
        const url = `${connection.serverUrl}/${encodeURIComponent(project)}/_apis/testplan/Plans/${planId}/Suites?${params.toString()}`;
        const headers: Record<string, string> = {
          Authorization: `Bearer ${accessToken}`,
        };

        const userAgent = userAgentProvider?.();
        if (userAgent) {
          headers["User-Agent"] = userAgent;
        }

        const response = await fetch(url, {
          method: "GET",
          headers,
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to list test suites (${response.status}): ${errorText}`);
        }

        const body = await response.json();
        const testSuites = body.value ?? [];
        const nextToken = response.headers.get("x-ms-continuationtoken") ?? undefined;

        // The API returns a flat list where the root suite is first, followed by all nested suites
        // We need to build a proper hierarchy by creating a map and assembling the tree

        // Create a map of all suites by ID for quick lookup
        const suiteMap = new Map();
        testSuites.forEach((suite: any) => {
          suiteMap.set(suite.id, {
            id: suite.id,
            name: suite.name,
            parentSuiteId: suite.parentSuite?.id,
            children: [] as any[],
          });
        });

        // Build the hierarchy by linking children to parents
        const roots: any[] = [];
        suiteMap.forEach((suite: any) => {
          if (suite.parentSuiteId && suiteMap.has(suite.parentSuiteId)) {
            // This is a child suite, add it to its parent's children array
            const parent = suiteMap.get(suite.parentSuiteId);
            parent.children.push(suite);
          } else {
            // This is a root suite (no parent or parent not in map)
            roots.push(suite);
          }
        });

        // Clean up the output - remove parentSuiteId and empty children arrays
        const cleanSuite = (suite: any): any => {
          const cleaned: any = {
            id: suite.id,
            name: suite.name,
          };
          if (suite.children && suite.children.length > 0) {
            cleaned.children = suite.children.map((child: any) => cleanSuite(child));
          }
          return cleaned;
        };

        const cleanedSuites = roots.map((root: any) => cleanSuite(root));

        const result: { testSuites: typeof cleanedSuites; continuationToken?: string } = {
          testSuites: cleanedSuites,
        };
        if (nextToken) {
          result.continuationToken = nextToken;
        }

        return {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error listing test suites: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // ============================================================================
  // TEST EXECUTION TOOLS - Phase 1 (Core)
  // ============================================================================

  // 1. Get Test Points
  server.tool(
    Test_Plan_Tools.get_test_points,
    "Get test points for a suite. Test points represent the intersection of test case + configuration, and are needed to create test runs.",
    {
      project: z.string().describe("Project ID or name"),
      planId: z.number().describe("Test plan ID"),
      suiteId: z.number().describe("Test suite ID"),
      testCaseId: z.string().optional().describe("Filter by test case ID"),
      configurationId: z.string().optional().describe("Filter by configuration ID"),
      includePointDetails: z.boolean().default(true).describe("Include full point details"),
      skip: z.number().optional().describe("Number of points to skip"),
      top: z.number().optional().describe("Max points to return"),
    },
    async ({ project, planId, suiteId, testCaseId, configurationId, includePointDetails, skip, top }) => {
      try {
        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        const testPoints = await testApi.getPoints(
          project,
          planId,
          suiteId,
          undefined, // witFields
          configurationId,
          testCaseId,
          undefined, // testPointIds
          includePointDetails,
          skip,
          top
        );

        return {
          content: [{ type: "text", text: JSON.stringify(testPoints, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error getting test points: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // 2. Create Test Run
  server.tool(
    Test_Plan_Tools.create_test_run,
    "Create a new test run for executing test points. This is equivalent to clicking 'Run for web application' in ADO Test Plans.",
    {
      project: z.string().describe("Project ID or name"),
      name: z.string().describe("Test run name"),
      planId: z.number().describe("Test plan ID"),
      pointIds: z.array(z.number()).describe("Array of test point IDs to include in run"),
      comment: z.string().optional().describe("Run comment"),
      automated: z.boolean().default(false).describe("Is this an automated run"),
      iteration: z.string().optional().describe("Iteration path"),
      state: z.enum(["NotStarted", "InProgress", "Waiting"]).default("InProgress").describe("Initial run state"),
    },
    async ({ project, name, planId, pointIds, comment, automated, iteration, state }) => {
      try {
        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        const runCreateModel: RunCreateModel = {
          name,
          plan: { id: planId.toString() },
          pointIds,
          configurationIds: [], // Empty array - configurations come from test points
          comment,
          automated,
          iteration,
          state,
        };

        const testRun = await testApi.createTestRun(runCreateModel, project);

        return {
          content: [{ type: "text", text: JSON.stringify(testRun, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error creating test run: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // 3. Get Test Results
  server.tool(
    Test_Plan_Tools.get_test_results,
    "Get test results for a run. Returns result IDs needed for updating outcomes and attaching evidence.",
    {
      project: z.string().describe("Project ID or name"),
      runId: z.number().describe("Test run ID"),
      detailsToInclude: z.enum(["None", "Iterations", "WorkItems", "SubResults"]).optional().describe("Details to include in results"),
      skip: z.number().optional().describe("Number to skip"),
      top: z.number().optional().describe("Max to return"),
    },
    async ({ project, runId, detailsToInclude, skip, top }) => {
      try {
        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        // Map string to enum value
        const detailsMap: Record<string, number> = {
          None: 0,
          Iterations: 1,
          WorkItems: 2,
          SubResults: 4,
        };

        const details = detailsToInclude ? detailsMap[detailsToInclude] : undefined;
        const testResults = await testApi.getTestResults(project, runId, details, skip, top);

        return {
          content: [{ type: "text", text: JSON.stringify(testResults, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error getting test results: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // 4. Update Test Results
  server.tool(
    Test_Plan_Tools.update_test_results,
    "Update test results with outcome, comments, and error messages.",
    {
      project: z.string().describe("Project ID or name"),
      runId: z.number().describe("Test run ID"),
      results: z
        .array(
          z.object({
            id: z.number().describe("Test result ID"),
            outcome: z.enum(["Passed", "Failed", "Blocked", "NotExecuted", "Inconclusive", "Timeout", "Aborted", "None"]).describe("Test outcome"),
            state: z.enum(["Pending", "Queued", "InProgress", "Paused", "Completed"]).optional().describe("Result state"),
            comment: z.string().optional().describe("Result comment (max 1000 chars)"),
            errorMessage: z.string().optional().describe("Error message if failed"),
            failureType: z.enum(["Known Issue", "New Issue", "Regression", "Unknown", "None"]).optional().describe("Failure classification"),
          })
        )
        .describe("Array of results to update"),
    },
    async ({ project, runId, results }) => {
      try {
        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        // Map outcome strings to enum values
        const outcomeMap: Record<string, number> = {
          Unspecified: 0,
          None: 1,
          Passed: 2,
          Failed: 3,
          Inconclusive: 4,
          Timeout: 5,
          Aborted: 6,
          Blocked: 7,
          NotExecuted: 8,
        };

        const resultsToUpdate: TestCaseResult[] = results.map((r) => ({
          id: r.id,
          outcome: outcomeMap[r.outcome]?.toString() || r.outcome,
          state: r.state,
          comment: r.comment,
          errorMessage: r.errorMessage,
          failureType: r.failureType,
        }));

        const updatedResults = await testApi.updateTestResults(resultsToUpdate, project, runId);

        return {
          content: [{ type: "text", text: JSON.stringify(updatedResults, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error updating test results: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // 5. Create Test Result Attachment
  server.tool(
    Test_Plan_Tools.create_test_result_attachment,
    "Attach evidence file (e.g., evidence.docx, screenshot) to a test result. Provide either filePath (recommended) or stream (base64).",
    {
      project: z.string().describe("Project ID or name"),
      runId: z.number().describe("Test run ID"),
      testCaseResultId: z.number().describe("Test case result ID"),
      fileName: z.string().optional().describe("Name of the attachment file (auto-detected from filePath if not provided)"),
      filePath: z.string().optional().describe("Absolute path to file on local filesystem. The file will be read and base64 encoded automatically. Preferred over stream parameter."),
      stream: z.string().optional().describe("Base64 encoded file content. Use filePath instead when possible to avoid context bloat."),
      comment: z.string().optional().describe("Attachment comment"),
      attachmentType: z.enum(["GeneralAttachment", "ConsoleLog", "Screenshot"]).default("GeneralAttachment").describe("Type of attachment"),
    },
    async ({ project, runId, testCaseResultId, fileName, filePath, stream, comment, attachmentType }) => {
      try {
        // Validate: must provide either filePath or stream
        if (!filePath && !stream) {
          return {
            content: [{ type: "text", text: "Error: Must provide either filePath or stream parameter" }],
            isError: true,
          };
        }

        let base64Content = stream;
        let attachmentFileName = fileName;

        // If filePath provided, read and encode the file
        if (filePath) {
          if (!fs.existsSync(filePath)) {
            return {
              content: [{ type: "text", text: `Error: File not found: ${filePath}` }],
              isError: true,
            };
          }
          const fileBuffer = fs.readFileSync(filePath);
          base64Content = fileBuffer.toString("base64");
          attachmentFileName = attachmentFileName || path.basename(filePath);
        }

        if (!attachmentFileName) {
          return {
            content: [{ type: "text", text: "Error: fileName is required when using stream parameter" }],
            isError: true,
          };
        }

        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        const attachmentRequest: TestAttachmentRequestModel = {
          fileName: attachmentFileName,
          stream: base64Content!, // Guaranteed to be set by either filePath or stream parameter
          comment,
          attachmentType,
        };

        const attachment = await testApi.createTestResultAttachment(attachmentRequest, project, runId, testCaseResultId);

        return {
          content: [{ type: "text", text: JSON.stringify(attachment, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error creating test result attachment: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // 6. Update Test Run
  server.tool(
    Test_Plan_Tools.update_test_run,
    "Update a test run (e.g., complete it, add comment, change state).",
    {
      project: z.string().describe("Project ID or name"),
      runId: z.number().describe("Test run ID"),
      state: z.enum(["NotStarted", "InProgress", "Completed", "Aborted", "Waiting"]).optional().describe("New run state"),
      comment: z.string().optional().describe("Run comment"),
      name: z.string().optional().describe("Update run name"),
      errorMessage: z.string().optional().describe("Error message if run failed"),
    },
    async ({ project, runId, state, comment, name, errorMessage }) => {
      try {
        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        const runUpdateModel: RunUpdateModel = {
          state,
          comment,
          name,
          errorMessage,
        };

        const updatedRun = await testApi.updateTestRun(runUpdateModel, project, runId);

        return {
          content: [{ type: "text", text: JSON.stringify(updatedRun, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error updating test run: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // ============================================================================
  // TEST EXECUTION TOOLS - Phase 2 (Step-Level)
  // ============================================================================

  // 7. Get Test Iterations
  server.tool(
    Test_Plan_Tools.get_test_iterations,
    "Get test iterations for a result, including step-by-step action results with actionPath values needed for step updates.",
    {
      project: z.string().describe("Project ID or name"),
      runId: z.number().describe("Test run ID"),
      testCaseResultId: z.number().describe("Test case result ID"),
      includeActionResults: z.boolean().default(true).describe("Include step-by-step action results"),
    },
    async ({ project, runId, testCaseResultId, includeActionResults }) => {
      try {
        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        const iterations = await testApi.getTestIterations(project, runId, testCaseResultId, includeActionResults);

        return {
          content: [{ type: "text", text: JSON.stringify(iterations, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error getting test iterations: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // 8. Update Test Step Results
  server.tool(
    Test_Plan_Tools.update_test_step_results,
    "Update individual test step outcomes with comments. Uses iterationDetails to set step-level results.",
    {
      project: z.string().describe("Project ID or name"),
      runId: z.number().describe("Test run ID"),
      testCaseResultId: z.number().describe("Test case result ID"),
      iterationId: z.number().default(1).describe("Iteration ID (usually 1 for manual tests)"),
      stepResults: z
        .array(
          z.object({
            actionPath: z.string().describe("Hex step path (e.g., '00000002' for step 1)"),
            stepIdentifier: z.string().describe("Step ID (e.g., '1' or '2;1' for shared steps)"),
            outcome: z.enum(["Passed", "Failed", "Blocked", "NotExecuted", "Inconclusive", "None"]).describe("Step outcome"),
            comment: z.string().optional().describe("Step comment"),
            errorMessage: z.string().optional().describe("Error message for failed step"),
          })
        )
        .describe("Array of step results to update"),
    },
    async ({ project, runId, testCaseResultId, iterationId, stepResults }) => {
      try {
        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        // Build the result with iterationDetails containing actionResults
        const resultsToUpdate: TestCaseResult[] = [
          {
            id: testCaseResultId,
            iterationDetails: [
              {
                id: iterationId,
                actionResults: stepResults.map((step) => ({
                  actionPath: step.actionPath,
                  stepIdentifier: step.stepIdentifier,
                  outcome: step.outcome,
                  comment: step.comment,
                  errorMessage: step.errorMessage,
                })),
              },
            ],
          },
        ];

        const updatedResults = await testApi.updateTestResults(resultsToUpdate, project, runId);

        return {
          content: [{ type: "text", text: JSON.stringify(updatedResults, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error updating test step results: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // 9. Create Step Attachment
  server.tool(
    Test_Plan_Tools.create_step_attachment,
    "Attach a screenshot or file to a specific test step. Provide either filePath (recommended) or stream (base64).",
    {
      project: z.string().describe("Project ID or name"),
      runId: z.number().describe("Test run ID"),
      testCaseResultId: z.number().describe("Test case result ID"),
      iterationId: z.number().default(1).describe("Iteration ID"),
      actionPath: z.string().optional().describe("Hex step path to attach to specific step (e.g., '00000002')"),
      fileName: z.string().optional().describe("Attachment filename (auto-detected from filePath if not provided)"),
      filePath: z.string().optional().describe("Absolute path to file on local filesystem. The file will be read and base64 encoded automatically. Preferred over stream parameter."),
      stream: z.string().optional().describe("Base64 encoded file content. Use filePath instead when possible to avoid context bloat."),
      comment: z.string().optional().describe("Attachment comment"),
    },
    async ({ project, runId, testCaseResultId, iterationId, actionPath, fileName, filePath, stream, comment }) => {
      try {
        // Validate: must provide either filePath or stream
        if (!filePath && !stream) {
          return {
            content: [{ type: "text", text: "Error: Must provide either filePath or stream parameter" }],
            isError: true,
          };
        }

        let base64Content = stream;
        let attachmentFileName = fileName;

        // If filePath provided, read and encode the file
        if (filePath) {
          if (!fs.existsSync(filePath)) {
            return {
              content: [{ type: "text", text: `Error: File not found: ${filePath}` }],
              isError: true,
            };
          }
          const fileBuffer = fs.readFileSync(filePath);
          base64Content = fileBuffer.toString("base64");
          attachmentFileName = attachmentFileName || path.basename(filePath);
        }

        if (!attachmentFileName) {
          return {
            content: [{ type: "text", text: "Error: fileName is required when using stream parameter" }],
            isError: true,
          };
        }

        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        const attachmentRequest: TestAttachmentRequestModel = {
          fileName: attachmentFileName,
          stream: base64Content!, // Guaranteed to be set by either filePath or stream parameter
          comment,
        };

        const attachment = await testApi.createTestIterationResultAttachment(attachmentRequest, project, runId, testCaseResultId, iterationId, actionPath);

        return {
          content: [{ type: "text", text: JSON.stringify(attachment, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error creating step attachment: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // ============================================================================
  // TEST EXECUTION TOOLS - Phase 3 (Nice to Have)
  // ============================================================================

  // 10. Get Test Run
  server.tool(
    Test_Plan_Tools.get_test_run,
    "Get details of a test run by ID.",
    {
      project: z.string().describe("Project ID or name"),
      runId: z.number().describe("Test run ID"),
      includeDetails: z.boolean().default(true).describe("Include run statistics and details"),
    },
    async ({ project, runId, includeDetails }) => {
      try {
        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        const testRun = await testApi.getTestRunById(project, runId, includeDetails);

        return {
          content: [{ type: "text", text: JSON.stringify(testRun, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error getting test run: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // 11. List Test Runs
  server.tool(
    Test_Plan_Tools.list_test_runs,
    "List test runs for a project, optionally filtered by plan.",
    {
      project: z.string().describe("Project ID or name"),
      planId: z.number().optional().describe("Filter by test plan ID"),
      automated: z.boolean().optional().describe("Filter by automated/manual"),
      includeRunDetails: z.boolean().default(true).describe("Include full run details"),
      skip: z.number().optional().describe("Number to skip"),
      top: z.number().default(100).describe("Max to return"),
    },
    async ({ project, planId, automated, includeRunDetails, skip, top }) => {
      try {
        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        const testRuns = await testApi.getTestRuns(
          project,
          undefined, // buildUri
          undefined, // owner
          undefined, // tmiRunId
          planId,
          includeRunDetails,
          automated,
          skip,
          top
        );

        return {
          content: [{ type: "text", text: JSON.stringify(testRuns, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error listing test runs: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );

  // 12. Create Test Run Attachment
  server.tool(
    Test_Plan_Tools.create_test_run_attachment,
    "Attach file to the overall test run (not specific result). Provide either filePath (recommended) or stream (base64).",
    {
      project: z.string().describe("Project ID or name"),
      runId: z.number().describe("Test run ID"),
      fileName: z.string().optional().describe("Name of the attachment file (auto-detected from filePath if not provided)"),
      filePath: z.string().optional().describe("Absolute path to file on local filesystem. The file will be read and base64 encoded automatically. Preferred over stream parameter."),
      stream: z.string().optional().describe("Base64 encoded file content. Use filePath instead when possible to avoid context bloat."),
      comment: z.string().optional().describe("Attachment comment"),
      attachmentType: z.enum(["GeneralAttachment", "ConsoleLog"]).default("GeneralAttachment").describe("Type of attachment"),
    },
    async ({ project, runId, fileName, filePath, stream, comment, attachmentType }) => {
      try {
        // Validate: must provide either filePath or stream
        if (!filePath && !stream) {
          return {
            content: [{ type: "text", text: "Error: Must provide either filePath or stream parameter" }],
            isError: true,
          };
        }

        let base64Content = stream;
        let attachmentFileName = fileName;

        // If filePath provided, read and encode the file
        if (filePath) {
          if (!fs.existsSync(filePath)) {
            return {
              content: [{ type: "text", text: `Error: File not found: ${filePath}` }],
              isError: true,
            };
          }
          const fileBuffer = fs.readFileSync(filePath);
          base64Content = fileBuffer.toString("base64");
          attachmentFileName = attachmentFileName || path.basename(filePath);
        }

        if (!attachmentFileName) {
          return {
            content: [{ type: "text", text: "Error: fileName is required when using stream parameter" }],
            isError: true,
          };
        }

        const connection = await connectionProvider();
        const testApi = await connection.getTestApi();

        const attachmentRequest: TestAttachmentRequestModel = {
          fileName: attachmentFileName,
          stream: base64Content!, // Guaranteed to be set by either filePath or stream parameter
          comment,
          attachmentType,
        };

        const attachment = await testApi.createTestRunAttachment(attachmentRequest, project, runId);

        return {
          content: [{ type: "text", text: JSON.stringify(attachment, null, 2) }],
        };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return {
          content: [{ type: "text", text: `Error creating test run attachment: ${errorMessage}` }],
          isError: true,
        };
      }
    }
  );
}

/*
 * Helper function to convert steps text to XML format required
 */
function convertStepsToXml(steps: string): string {
  // Accepts steps in the format: '1. Step one|Expected result one\n2. Step two|Expected result two'
  const stepsLines = steps.split("\n").filter((line) => line.trim() !== "");

  let xmlSteps = `<steps id="0" last="${stepsLines.length}">`;

  for (let i = 0; i < stepsLines.length; i++) {
    const stepLine = stepsLines[i].trim();
    if (stepLine) {
      // Split step and expected result by '|', fallback to default if not provided
      const [stepPart, expectedPart] = stepLine.split("|").map((s) => s.trim());
      const stepMatch = stepPart.match(/^(\d+)\.\s*(.+)$/);
      const stepText = stepMatch ? stepMatch[2] : stepPart;
      const expectedText = expectedPart || "Verify step completes successfully";

      xmlSteps += `
                <step id="${i + 1}" type="ActionStep">
                    <parameterizedString isformatted="true">${escapeXml(stepText)}</parameterizedString>
                    <parameterizedString isformatted="true">${escapeXml(expectedText)}</parameterizedString>
                </step>`;
    }
  }

  xmlSteps += "</steps>";
  return xmlSteps;
}

/*
 * Helper function to escape XML special characters
 */
function escapeXml(unsafe: string): string {
  return unsafe.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case "&":
        return "&amp;";
      case "'":
        return "&apos;";
      case '"':
        return "&quot;";
      default:
        return c;
    }
  });
}

export { Test_Plan_Tools, configureTestPlanTools };
