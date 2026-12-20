import { createLocalStore } from "./localStore.mjs";
import { createDynamoStore } from "./dynamoStore.mjs";

export function stripDbKeys(item, pkAttr = "pk", skAttr = "sk") {
  if (!item) return null;
  const copy = { ...item };
  delete copy[pkAttr];
  delete copy[skAttr];
  delete copy.entityType;
  return copy;
}

export function createStore(config) {
  if (config.storage.backend === "dynamodb") {
    return createDynamoStore({
      tableName: config.aws.dynamoTable,
      region: config.aws.region,
      pkAttr: config.aws.pkAttr,
      skAttr: config.aws.skAttr,
      accessKeyId: config.aws.accessKeyId,
      secretAccessKey: config.aws.secretAccessKey,
      sessionToken: config.aws.sessionToken
    });
  }

  return createLocalStore({
    filePath: config.storage.localDataFile,
    pkAttr: config.aws.pkAttr,
    skAttr: config.aws.skAttr
  });
}
