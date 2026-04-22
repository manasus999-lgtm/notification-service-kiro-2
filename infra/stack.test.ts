import { App } from "aws-cdk-lib";
import { Template, Match } from "aws-cdk-lib/assertions";
import { describe, it, beforeAll } from "vitest";
import { NotificationServiceStack } from "./stack";

describe("NotificationServiceStack", () => {
  let template: Template;

  beforeAll(() => {
    const app = new App();
    const stack = new NotificationServiceStack(app, "TestStack");
    template = Template.fromStack(stack);
  });

  // Requirements 7.1 — all 5 resource types are present
  describe("Resource presence (Requirement 7.1)", () => {
    it("has exactly one API Gateway RestApi", () => {
      template.resourceCountIs("AWS::ApiGateway::RestApi", 1);
    });

    it("has at least two Lambda functions (API handler and worker)", () => {
      // ApiHandlerFunction + WorkerFunction = 2 (plus CDK may add log retention lambdas)
      const functions = template.findResources("AWS::Lambda::Function");
      const appFunctions = Object.values(functions).filter(
        (fn: any) =>
          fn.Properties?.Handler === "api/handler.handler" ||
          fn.Properties?.Handler === "worker/handler.handler"
      );
      expect(appFunctions).toHaveLength(2);
    });

    it("has at least two SQS queues (MainQueue and DLQ)", () => {
      const queues = template.findResources("AWS::SQS::Queue");
      expect(Object.keys(queues).length).toBeGreaterThanOrEqual(2);
    });

    it("has an SQS event source mapping", () => {
      template.resourceCountIs("AWS::Lambda::EventSourceMapping", 1);
    });
  });

  // Requirements 7.2 — MainQueue references DLQ with maxReceiveCount: 3
  describe("MainQueue configuration (Requirement 7.2)", () => {
    it("has a RedrivePolicy with maxReceiveCount of 3", () => {
      template.hasResourceProperties("AWS::SQS::Queue", {
        RedrivePolicy: Match.objectLike({
          maxReceiveCount: 3,
        }),
      });
    });

    it("MainQueue RedrivePolicy references the DLQ ARN", () => {
      template.hasResourceProperties("AWS::SQS::Queue", {
        RedrivePolicy: Match.objectLike({
          deadLetterTargetArn: Match.objectLike({
            "Fn::GetAtt": Match.arrayWith([Match.stringLikeRegexp("DeadLetterQueue"), "Arn"]),
          }),
        }),
      });
    });
  });

  // Requirements 7.2 / 5.4 — DLQ has 14-day retention (1,209,600 seconds)
  describe("DLQ configuration (Requirements 5.4, 7.2)", () => {
    it("has a queue with MessageRetentionPeriod of 1209600 seconds (14 days)", () => {
      template.hasResourceProperties("AWS::SQS::Queue", {
        MessageRetentionPeriod: 1209600,
      });
    });
  });

  // Requirements 7.3 — WorkerFunction has SQS event source mapping to MainQueue
  describe("WorkerFunction event source (Requirement 7.3)", () => {
    it("has an EventSourceMapping pointing to the MainQueue", () => {
      template.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
        EventSourceArn: Match.objectLike({
          "Fn::GetAtt": Match.arrayWith([Match.stringLikeRegexp("MainQueue"), "Arn"]),
        }),
      });
    });

    it("EventSourceMapping targets the WorkerFunction", () => {
      // Find the WorkerFunction logical ID
      const functions = template.findResources("AWS::Lambda::Function", {
        Properties: { Handler: "worker/handler.handler" },
      });
      const workerLogicalId = Object.keys(functions)[0];

      template.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
        FunctionName: Match.objectLike({
          Ref: workerLogicalId,
        }),
      });
    });
  });

  // Requirements 7.4 — ApiHandlerFunction has QUEUE_URL environment variable
  describe("ApiHandlerFunction environment (Requirement 7.4)", () => {
    it("has QUEUE_URL environment variable set to the MainQueue URL", () => {
      template.hasResourceProperties("AWS::Lambda::Function", {
        Handler: "api/handler.handler",
        Environment: {
          Variables: Match.objectLike({
            QUEUE_URL: Match.objectLike({
              Ref: Match.stringLikeRegexp("MainQueue"),
            }),
          }),
        },
      });
    });
  });

  // Requirements 7.5 — both Lambda functions use Node.js LTS runtime
  describe("Lambda runtime (Requirement 7.5)", () => {
    it("ApiHandlerFunction uses nodejs22.x runtime", () => {
      template.hasResourceProperties("AWS::Lambda::Function", {
        Handler: "api/handler.handler",
        Runtime: "nodejs22.x",
      });
    });

    it("WorkerFunction uses nodejs22.x runtime", () => {
      template.hasResourceProperties("AWS::Lambda::Function", {
        Handler: "worker/handler.handler",
        Runtime: "nodejs22.x",
      });
    });
  });
});
