import { signAwsRequest } from "../aws/sigv4.mjs";
import { AppError } from "../lib/errors.mjs";

export function marshallValue(value) {
  if (value === null || value === undefined) return { NULL: true };
  if (typeof value === "string") return { S: value };
  if (typeof value === "number") return Number.isFinite(value) ? { N: String(value) } : { NULL: true };
  if (typeof value === "boolean") return { BOOL: value };
  if (Array.isArray(value)) return { L: value.map(marshallValue) };
  if (typeof value === "object") {
    const M = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) M[k] = marshallValue(v);
    }
    return { M };
  }
  return { S: String(value) };
}

export function marshallItem(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = marshallValue(v);
  }
  return out;
}

export function unmarshallValue(attr) {
  if (!attr || typeof attr !== "object") return null;
  if ("S" in attr) return attr.S;
  if ("N" in attr) return Number(attr.N);
  if ("BOOL" in attr) return Boolean(attr.BOOL);
  if ("NULL" in attr) return null;
  if ("L" in attr) return attr.L.map(unmarshallValue);
  if ("M" in attr) {
    const obj = {};
    for (const [k, v] of Object.entries(attr.M)) {
      obj[k] = unmarshallValue(v);
    }
    return obj;
  }
  if ("SS" in attr) return [...attr.SS];
  if ("NS" in attr) return attr.NS.map(Number);
  return null;
}

export function unmarshallItem(item) {
  if (!item) return null;
  const out = {};
  for (const [k, v] of Object.entries(item)) {
    out[k] = unmarshallValue(v);
  }
  return out;
}

// Zero-dependency DynamoDB client using AWS SigV4 + native fetch for minimal Lambda cold starts.
export function createDynamoStore({
  tableName = "AndaazSeData",
  region = "us-east-1",
  pkAttr = "pk",
  skAttr = "sk",
  accessKeyId = "",
  secretAccessKey = "",
  sessionToken = "",
  fetchImpl = globalThis.fetch
} = {}) {
  const host = `dynamodb.${region}.amazonaws.com`;

  // Read live process.env credentials when not explicitly injected so warm Lambda STS rotations never go stale.
  function resolveCreds() {
    return {
      keyId: accessKeyId || process.env.AWS_ACCESS_KEY_ID || "",
      secretKey: secretAccessKey || process.env.AWS_SECRET_ACCESS_KEY || "",
      token: sessionToken || process.env.AWS_SESSION_TOKEN || ""
    };
  }

  async function callDynamo(operation, payload) {
    const { keyId, secretKey, token } = resolveCreds();
    if (!keyId || !secretKey) {
      throw new AppError(
        500,
        "AWS_CREDENTIALS_MISSING",
        "AWS credentials are not available for DynamoDB access"
      );
    }
    const body = JSON.stringify(payload);
    const headers = signAwsRequest({
      method: "POST",
      host,
      path: "/",
      headers: {
        "content-type": "application/x-amz-json-1.0",
        "x-amz-target": `DynamoDB_20120810.${operation}`
      },
      body,
      region,
      service: "dynamodb",
      accessKeyId: keyId,
      secretAccessKey: secretKey,
      sessionToken: token
    });

    const response = await fetchImpl(`https://${host}/`, {
      method: "POST",
      headers,
      body
    });

    const rawText = typeof response.text === "function"
      ? await response.text()
      : JSON.stringify(await response.json());

    let data = {};
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = { message: rawText.slice(0, 200) };
      }
    }

    if (!response.ok) {
      const type = String(data.__type || "").split("#").pop() || "DynamoDBError";
      if (type === "ProvisionedThroughputExceededException" || type === "ThrottlingException") {
        throw new AppError(503, "DATABASE_THROTTLED", "Database is temporarily busy. Please retry shortly.");
      }
      const err = new Error(data.message || data.Message || `DynamoDB ${operation} failed`);
      err.code = type;
      err.statusCode = response.status;
      throw err;
    }
    return data;
  }

  return {
    backend: "dynamodb",

    async getItem(pk, sk) {
      const res = await callDynamo("GetItem", {
        TableName: tableName,
        Key: marshallItem({ [pkAttr]: pk, [skAttr]: sk })
      });
      return res.Item ? unmarshallItem(res.Item) : null;
    },

    async putItem(item, { ifNotExists = false } = {}) {
      const payload = {
        TableName: tableName,
        Item: marshallItem(item)
      };
      if (ifNotExists) {
        payload.ConditionExpression = "attribute_not_exists(#pk) AND attribute_not_exists(#sk)";
        payload.ExpressionAttributeNames = { "#pk": pkAttr, "#sk": skAttr };
      }
      await callDynamo("PutItem", payload);
      return item;
    },

    async deleteItem(pk, sk) {
      await callDynamo("DeleteItem", {
        TableName: tableName,
        Key: marshallItem({ [pkAttr]: pk, [skAttr]: sk })
      });
      return true;
    },

    async queryByPk(pk, { skPrefix = "", limit = 100, scanForward = true } = {}) {
      const exprNames = { "#pk": pkAttr };
      const exprValues = { ":pk": marshallValue(pk) };
      let keyCond = "#pk = :pk";

      if (skPrefix) {
        exprNames["#sk"] = skAttr;
        exprValues[":sk"] = marshallValue(skPrefix);
        keyCond += " AND begins_with(#sk, :sk)";
      }

      const items = [];
      let lastKey;
      do {
        const res = await callDynamo("Query", {
          TableName: tableName,
          KeyConditionExpression: keyCond,
          ExpressionAttributeNames: exprNames,
          ExpressionAttributeValues: exprValues,
          Limit: limit - items.length,
          ScanIndexForward: scanForward,
          ...(lastKey ? { ExclusiveStartKey: lastKey } : {})
        });
        for (const raw of res.Items || []) {
          items.push(unmarshallItem(raw));
        }
        lastKey = res.LastEvaluatedKey;
      } while (lastKey && items.length < limit);

      return items;
    },

    // shortcut: uses filtered Scan for global catalog reads; upgrade to a DynamoDB GSI (entityType-pk) if global catalog exceeds a few thousand items.
    async scanByEntityType(entityType, { limit = 200 } = {}) {
      const items = [];
      let lastKey;
      do {
        const res = await callDynamo("Scan", {
          TableName: tableName,
          FilterExpression: "entityType = :et",
          ExpressionAttributeValues: { ":et": marshallValue(entityType) },
          ...(lastKey ? { ExclusiveStartKey: lastKey } : {})
        });
        for (const raw of res.Items || []) {
          items.push(unmarshallItem(raw));
          if (items.length >= limit) break;
        }
        lastKey = res.LastEvaluatedKey;
      } while (lastKey && items.length < limit);

      return items;
    }
  };
}
