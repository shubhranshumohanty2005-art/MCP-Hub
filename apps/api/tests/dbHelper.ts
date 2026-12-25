import {
  AgentModel,
  AlertModel,
  ApprovalModel,
  AuditLogModel,
  CounterModel,
  FindingModel,
  LlmModelEventModel,
  PolicyModel,
  ScanModel,
  ServerModel,
  ServerVersionModel,
  ToolCallModel,
  ToolModel,
  UserModel,
} from "@mcphub/db";

export function suiteMongoUri(baseUri: string, suiteName: string): string {
  const url = new URL(baseUri);
  url.pathname = `/mcphub_api_test_${suiteName}`;
  return url.toString();
}

export async function clearTestDatabase(): Promise<void> {
  await Promise.all([
    UserModel.deleteMany({}),
    ServerModel.deleteMany({}),
    ServerVersionModel.deleteMany({}),
    ToolModel.deleteMany({}),
    ScanModel.deleteMany({}),
    FindingModel.deleteMany({}),
    PolicyModel.deleteMany({}),
    ApprovalModel.deleteMany({}),
    AgentModel.deleteMany({}),
    ToolCallModel.deleteMany({}),
    AuditLogModel.deleteMany({}),
    CounterModel.deleteMany({}),
    AlertModel.deleteMany({}),
    LlmModelEventModel.deleteMany({}),
  ]);
}
