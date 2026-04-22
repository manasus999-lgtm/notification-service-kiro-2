---
inclusion: always
---
<!------------------------------------------------------------------------------------
   Add rules to this file or a short description and have Kiro refine them for you.
   
   Learn about inclusion modes: https://kiro.dev/docs/steering/#inclusion-modes
-------------------------------------------------------------------------------------> 
- Use Node.js (latest LTS) for all Lambda functions
- Use TypeScript for implementation

- Use AWS Lambda for compute
- Use API Gateway for HTTP endpoints
- Use Amazon SQS for queue and DLQ
- Ensure proper separation between API handler and worker

- Follow clean folder structure:
  - /api (API handlers)
  - /worker (queue processors)
  - /infra (CDK code)
- Keep functions small and single responsibility

- Use structured logging (JSON logs)
- Ensure consistent error response format
- Do not swallow errors in worker; allow retries to trigger

- Use AWS CDK for infrastructure
- Use latest Node.js runtime for Lambda
- Configure SQS with DLQ and retry policy