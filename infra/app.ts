import * as cdk from "aws-cdk-lib";
import { NotificationServiceStack } from "./stack.js";

const app = new cdk.App();

new NotificationServiceStack(app, "NotificationServiceStack");

app.synth();
