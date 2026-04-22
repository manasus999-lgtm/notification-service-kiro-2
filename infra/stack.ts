import * as cdk from "aws-cdk-lib";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as apigateway from "aws-cdk-lib/aws-apigateway";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { Duration } from "aws-cdk-lib";
import { Construct } from "constructs";

export class NotificationServiceStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // Dead Letter Queue — 14-day retention (1,209,600 seconds)
    const deadLetterQueue = new sqs.Queue(this, "DeadLetterQueue", {
      retentionPeriod: Duration.seconds(1_209_600),
    });

    // Main Queue — references DLQ with maxReceiveCount of 3
    const mainQueue = new sqs.Queue(this, "MainQueue", {
      deadLetterQueue: {
        queue: deadLetterQueue,
        maxReceiveCount: 3,
      },
    });

    // API Handler Lambda — Node.js LTS, QUEUE_URL env var, SendMessage permission
    const apiHandlerFunction = new lambda.Function(this, "ApiHandlerFunction", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "api/handler.handler",
      code: lambda.Code.fromAsset("."),
      environment: {
        QUEUE_URL: mainQueue.queueUrl,
      },
    });

    mainQueue.grantSendMessages(apiHandlerFunction);

    // Worker Lambda — Node.js LTS, triggered by MainQueue via SqsEventSource
    const workerFunction = new lambda.Function(this, "WorkerFunction", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "worker/handler.handler",
      code: lambda.Code.fromAsset("."),
    });

    workerFunction.addEventSource(new SqsEventSource(mainQueue));

    // REST API — POST /notify integrated to ApiHandlerFunction
    const restApi = new apigateway.RestApi(this, "RestApi");

    const notifyResource = restApi.root.addResource("notify");
    notifyResource.addMethod(
      "POST",
      new apigateway.LambdaIntegration(apiHandlerFunction)
    );
  }
}
