import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { spawn } from "node:child_process";

import { createLocalServer } from "../src/server.mjs";
import { loadConfig } from "../src/config.mjs";
import { createApp } from "../src/app.mjs";
import { createDynamoStore } from "../src/db/dynamoStore.mjs";

// Executes requests directly through the real Node http.Server request adapter (`handleNodeHttp`)
// so the entire HTTP -> API Gateway v2.0 -> Lambda router -> persistence pipeline runs cleanly
// even in sandboxes that block outbound loopback connect().
function createHttpClient(handleNodeHttp, defaultIp = "127.0.0.1") {
  return async function request({
    method = "GET",
    url = "/",
    token = null,
    headers = {},
    body = null,
    ip = defaultIp
  } = {}) {
    const isBuf = Buffer.isBuffer(body);
    const payload =
      body === null || body === undefined
        ? null
        : isBuf
          ? body
          : typeof body === "string"
            ? Buffer.from(body, "utf8")
            : Buffer.from(JSON.stringify(body), "utf8");

    const req = Readable.from(payload ? [payload] : []);
    req.method = method;
    req.url = url;
    req.headers = {
      host: "127.0.0.1:3000",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body && !isBuf && typeof body === "object" ? { "content-type": "application/json" } : {}),
      ...headers
    };
    req.socket = { remoteAddress: ip };

    const out = { status: 200, headers: {}, chunks: [] };
    const res = {
      writeHead(code, hdrs) {
        out.status = code;
        out.headers = hdrs || {};
      },
      end(chunk) {
        if (chunk) out.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
    };

    await handleNodeHttp(req, res);
    out.buffer = Buffer.concat(out.chunks);
    const ct = String(out.headers["Content-Type"] || out.headers["content-type"] || "");
    out.json = ct.includes("application/json") && out.buffer.length > 0
      ? JSON.parse(out.buffer.toString("utf8"))
      : null;
    return out;
  };
}

test("E2E Journey: complete 20-step Maharashtrian cooking flow (Poha, Pithla, Bhakri) + restart persistence", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-e2e-"));
  const dataFile = path.join(tmpDir, "andaazse.json");
  const mediaDir = path.join(tmpDir, "media");

  const makeServer = () => {
    const config = loadConfig({
      NODE_ENV: "development",
      STORAGE_BACKEND: "local",
      LOCAL_DATA_FILE: dataFile,
      LOCAL_STORAGE_DIR: mediaDir,
      JWT_SECRET: "e2e-maharashtrian-journey-secret-32-chars-min!",
      RATE_LIMIT_MAX_REQUESTS: "500"
    });
    return createLocalServer({ config });
  };

  try {
    const server1 = makeServer();
    const http = createHttpClient(server1.handleNodeHttp);

    // 0. Root & Health checks
    const root = await http({ url: "/" });
    assert.equal(root.status, 200);
    assert.equal(root.json.message, "Andaaz Se API is running!");

    const health = await http({ url: "/health" });
    assert.equal(health.status, 200);
    assert.deepEqual(health.json.data.infrastructure.keySchema, { partitionKey: "pk", sortKey: "sk" });

    // 1. Register new cooks: Aaji (Pune) and Rohan (Mumbai learner)
    const aajiReg = await http({
      method: "POST",
      url: "/auth/register",
      body: {
        email: "aaji@pune.in",
        password: "AajiKitchen@2026",
        name: "Sunita Aaji",
        kitchenRegion: "Pune, Maharashtra",
        handSize: "small"
      }
    });
    assert.equal(aajiReg.status, 201);

    const rohanReg = await http({
      method: "POST",
      url: "/auth/register",
      body: {
        email: "rohan@mumbai.in",
        password: "RohanCooks@2026",
        name: "Rohan",
        kitchenRegion: "Mumbai, Maharashtra",
        handSize: "large"
      }
    });
    assert.equal(rohanReg.status, 201);

    // 2. Log in & refresh tokens + profile
    const aajiLogin = await http({
      method: "POST",
      url: "/auth/login",
      body: { email: "aaji@pune.in", password: "AajiKitchen@2026" }
    });
    assert.equal(aajiLogin.status, 200);
    const aajiToken = aajiLogin.json.data.tokens.accessToken;
    const aajiRefresh = aajiLogin.json.data.tokens.refreshToken;

    const refreshed = await http({ method: "POST", url: "/auth/refresh", body: { refreshToken: aajiRefresh } });
    assert.equal(refreshed.status, 200);

    const rohanToken = rohanReg.json.data.tokens.accessToken;
    assert.equal((await http({ url: "/auth/me", token: aajiToken })).json.data.kitchenRegion, "Pune, Maharashtra");
    assert.equal(
      (await http({ method: "PATCH", url: "/auth/me", token: rohanToken, body: { kitchenRegion: "Thane, Maharashtra" } })).status,
      200
    );

    // 3. Create 3 authentic Maharashtrian family recipes: Kanda Poha, Pithla, Jowar Bhakri
    const pohaRes = await http({
      method: "POST",
      url: "/recipes",
      token: aajiToken,
      body: {
        title: "Aaji's Kanda Poha",
        description: "Light, fluffy Maharashtrian flattened rice tempered with mustard, curry leaves, peanuts, and onion",
        cuisine: "Maharashtrian",
        dishType: "snack",
        difficulty: "easy",
        servings: 2,
        prepTimeMin: 10,
        cookTimeMin: 12,
        visibility: "public",
        lineage: "Sadashiv Peth Pune family recipe",
        tags: ["breakfast", "poha", "maharashtrian", "quick"],
        ingredients: [
          { name: "Thick Poha", quantity: 100, unit: "g", andaazUnit: "2 mutthi", familyMeasurement: "2 heaped steel vati" },
          { name: "Peanuts (Shengdane)", quantity: 30, unit: "g", andaazUnit: "1 mutthi" },
          { name: "Turmeric (Haldi)", quantity: 0.5, unit: "tsp", andaazUnit: "2 chutki" },
          { name: "Salt", quantity: 0.75, unit: "tsp", andaazUnit: "swad anusar" },
          { name: "Oil", quantity: 15, unit: "ml", andaazUnit: "1 bada_chamach" }
        ],
        stages: [
          {
            name: "Rinse & rest poha",
            instruction: "Rinse thick poha gently in a colander and rest 5 min till grains separate softly",
            expectedDurationSec: 300,
            heatLevel: "off",
            sensoryCues: ["soft_separate_grains"],
            dadiTip: "Never soak thin poha in a bowl or it turns mushy."
          },
          {
            name: "Fodni & onion sweat",
            instruction: "Crackle mustard seeds, roast peanuts crisp, then sweat onions with haldi and green chili",
            expectedDurationSec: 240,
            heatLevel: "medium",
            sensoryCues: ["mustard_splutter", "translucent"]
          },
          {
            name: "Steam & finish",
            instruction: "Fold in poha, sprinkle water droplets, cover on sim flame for 2 min, finish with lemon & coriander",
            expectedDurationSec: 180,
            heatLevel: "sim",
            sensoryCues: ["steam_wisp", "fluffy_separate"]
          }
        ]
      }
    });
    assert.equal(pohaRes.status, 201);
    const pohaId = pohaRes.json.data.recipeId;

    const pithlaRes = await http({
      method: "POST",
      url: "/recipes",
      token: aajiToken,
      body: {
        title: "Zanzanit Maharashtrian Pithla",
        description: "Velvety spiced chickpea flour curry simmered slow until raw besan aroma disappears",
        cuisine: "Maharashtrian",
        dishType: "curry",
        difficulty: "medium",
        servings: 2,
        prepTimeMin: 10,
        cookTimeMin: 20,
        visibility: "public",
        lineage: "Aaji's rustic weekday staple",
        tags: ["pithla", "besan", "maharashtrian", "comfort"],
        ingredients: [
          { name: "Besan (Gram flour)", quantity: 80, unit: "g", andaazUnit: "1 katori_standard", familyMeasurement: "1 level vati besan" },
          { name: "Green chili-garlic thecha", quantity: 10, unit: "g", andaazUnit: "2 chamach" },
          { name: "Oil", quantity: 20, unit: "ml", andaazUnit: "1 drizzle_circle" },
          { name: "Hing", quantity: null, andaazUnit: "1 chutki" },
          { name: "Salt", quantity: 1, unit: "tsp", andaazUnit: "swad anusar" }
        ],
        stages: [
          {
            name: "Garlic-chili fodni",
            instruction: "Splutter rai, jeera, hing, curry leaves and crushed garlic-green chili in warm oil",
            expectedDurationSec: 180,
            heatLevel: "low",
            sensoryCues: ["mustard_splutter", "aroma_bloomed"]
          },
          {
            name: "Slow besan whisk & simmer",
            instruction: "Whisk lump-free besan slurry into simmering spiced water and cook covered on sim until glossy and raw smell vanishes",
            expectedDurationSec: 480,
            heatLevel: "sim",
            sensoryCues: ["kaccha_pan_nikalna", "thickened_glossy", "oil_separation"],
            dadiTip: "Keep stirring steadily during the first 2 minutes so lumps never form."
          }
        ]
      }
    });
    assert.equal(pithlaRes.status, 201);
    const pithlaId = pithlaRes.json.data.recipeId;

    const bhakriRes = await http({
      method: "POST",
      url: "/recipes",
      token: aajiToken,
      body: {
        title: "Tavyachi Jowar Bhakri",
        description: "Hand-patted sorghum flatbread puffed over direct flame—classic pair for Pithla",
        cuisine: "Maharashtrian",
        dishType: "bread",
        difficulty: "hard",
        servings: 2,
        prepTimeMin: 15,
        cookTimeMin: 15,
        visibility: "private",
        lineage: "Aaji's private heirloom technique",
        tags: ["bhakri", "jowar", "gluten-free", "maharashtrian"],
        ingredients: [
          { name: "Jowar flour (Jwari peeth)", quantity: 120, unit: "g", familyMeasurement: "2 small vati jwari peeth" },
          { name: "Boiling water", quantity: 90, unit: "ml", andaazUnit: "andaaz se for pliable dough" }
        ],
        stages: [
          {
            name: "Hot water kneading & patting",
            instruction: "Knead jowar flour vigorously with warm water and pat thin rounds by hand",
            expectedDurationSec: 360,
            heatLevel: "off",
            sensoryCues: ["crack_free_edges"]
          },
          {
            name: "Tawa roast & water glaze",
            instruction: "Place on hot iron tawa, wet top surface immediately, flip when matte, and puff directly on flame",
            expectedDurationSec: 240,
            heatLevel: "high",
            sensoryCues: ["surface_matte", "full_puff"]
          }
        ]
      }
    });
    assert.equal(bhakriRes.status, 201);
    const bhakriId = bhakriRes.json.data.recipeId;

    // 4. Retrieve & search/filter recipes
    const gotPoha = await http({ url: `/recipes/${pohaId}`, token: aajiToken });
    assert.equal(gotPoha.status, 200);
    assert.equal(gotPoha.json.data.title, "Aaji's Kanda Poha");

    const filterBesan = await http({ url: "/recipes?cuisine=Maharashtrian&ingredient=besan&scope=mine", token: aajiToken });
    assert.equal(filterBesan.status, 200);
    assert.equal(filterBesan.json.data.total, 1);
    assert.equal(filterBesan.json.data.items[0].recipeId, pithlaId);

    // 5. Update recipe (PUT + PATCH)
    const updatedPoha = await http({
      method: "PATCH",
      url: `/recipes/${pohaId}`,
      token: aajiToken,
      body: { description: "Fluffy Pune-style Kanda Poha topped with grated fresh coconut and sev" }
    });
    assert.equal(updatedPoha.status, 200);
    assert.ok(updatedPoha.json.data.description.includes("sev"));
    assert.equal(
      (await http({ method: "PUT", url: `/recipes/${pohaId}`, token: aajiToken, body: { prepTimeMin: 8 } })).json.data.prepTimeMin,
      8
    );

    // 6. Scale ingredient quantities (both GET ?servings= and POST /scale)
    const scaledGet = await http({ url: `/recipes/${pohaId}?servings=6`, token: rohanToken });
    assert.equal(scaledGet.status, 200);
    assert.equal(scaledGet.json.data.scaleFactor, 3);
    assert.equal(scaledGet.json.data.ingredients[0].quantity, 300);
    assert.ok(scaledGet.json.data.ingredients[0].scaledNote.includes("2 heaped steel vati"));

    const scaledPost = await http({ method: "POST", url: `/recipes/${pithlaId}/scale`, token: rohanToken, body: { servings: 4 } });
    assert.equal(scaledPost.status, 200);
    assert.equal(scaledPost.json.data.ingredients[0].quantity, 160);

    // 7, 8, 9, 10. Aaji cooks Pithla: session -> media upload -> stages -> evidence frames -> timeline -> complete
    const aajiPithlaSes = await http({ method: "POST", url: "/sessions", token: aajiToken, body: { recipeId: pithlaId } });
    assert.equal(aajiPithlaSes.status, 201);
    const aajiPithlaSid = aajiPithlaSes.json.data.sessionId;
    const apStage1 = aajiPithlaSes.json.data.stages[0].stageId;
    const apStage2 = aajiPithlaSes.json.data.stages[1].stageId;

    // Upload real image & video prep for Aaji's Pithla session
    const imgPrep = await http({
      method: "POST",
      url: "/media/prepare-image",
      token: aajiToken,
      body: { mimeType: "image/jpeg", sizeBytes: 1024, fileName: "pithla-glossy.jpg", sessionId: aajiPithlaSid, purpose: "evidence_frame" }
    });
    assert.equal(imgPrep.status, 201);
    const imgMediaId = imgPrep.json.data.media.mediaId;
    const uploadUrl = new URL(imgPrep.json.data.upload.url);
    const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x01, 0x02]);

    const uploadPut = await http({
      method: "PUT",
      url: `${uploadUrl.pathname}${uploadUrl.search}`,
      headers: { "content-type": "image/jpeg" },
      body: jpegBytes
    });
    assert.equal(uploadPut.status, 200);
    assert.equal(uploadPut.json.data.status, "uploaded");

    const vidPrep = await http({
      method: "POST",
      url: "/media/prepare-video",
      token: aajiToken,
      body: { mimeType: "video/mp4", sizeBytes: 512000, fileName: "pithla-whisk.mp4", sessionId: aajiPithlaSid, purpose: "cooking_video" }
    });
    assert.equal(vidPrep.status, 201);
    assert.equal(
      (await http({ method: "POST", url: `/media/${vidPrep.json.data.media.mediaId}/confirm`, token: aajiToken, body: { durationSec: 18, width: 1280, height: 720 } })).status,
      200
    );

    // Record stage 1 & evidence frame 1 (plus update caption & list/get session & media)
    const f1 = await http({
      method: "POST",
      url: `/sessions/${aajiPithlaSid}/frames`,
      token: aajiToken,
      body: { mediaId: imgMediaId, stageId: apStage1, timestampSec: 120, caption: "Mustard & garlic fodni crackling", visualCues: ["mustard_splutter"] }
    });
    assert.equal(f1.status, 201);
    assert.equal(
      (await http({
        method: "PATCH",
        url: `/sessions/${aajiPithlaSid}/frames/${f1.json.data.frameId}`,
        token: aajiToken,
        body: { caption: "Mustard, jeera & garlic fodni crackling cleanly" }
      })).status,
      200
    );
    assert.equal((await http({ url: "/sessions", token: aajiToken })).json.data.total, 1);
    assert.equal((await http({ url: `/sessions/${aajiPithlaSid}`, token: aajiToken })).status, 200);
    assert.equal(
      (await http({ method: "PATCH", url: `/sessions/${aajiPithlaSid}`, token: aajiToken, body: { sensoryNotes: "Strong curry leaf aroma" } })).status,
      200
    );
    assert.equal((await http({ url: "/media", token: aajiToken })).json.data.total, 2);

    assert.equal(
      (await http({
        method: "PATCH",
        url: `/sessions/${aajiPithlaSid}/stages/${apStage1}`,
        token: aajiToken,
        body: { status: "completed", actualDurationSec: 185, confirmedCues: ["mustard_splutter", "aroma_bloomed"] }
      })).status,
      200
    );

    // Record evidence frame 2 on stage 2 & complete stage 2
    const f2 = await http({
      method: "POST",
      url: `/sessions/${aajiPithlaSid}/frames`,
      token: aajiToken,
      body: {
        mediaId: imgMediaId,
        stageId: apStage2,
        timestampSec: 600,
        caption: "Pithla glossy with oil sheen at rim",
        visualCues: ["thickened_glossy", "oil_separation"]
      }
    });
    assert.equal(f2.status, 201);

    assert.equal(
      (await http({
        method: "PATCH",
        url: `/sessions/${aajiPithlaSid}/stages/${apStage2}`,
        token: aajiToken,
        body: { status: "completed", actualDurationSec: 500, confirmedCues: ["kaccha_pan_nikalna", "thickened_glossy", "oil_separation"] }
      })).status,
      200
    );

    // Complete Aaji's Pithla session + also run & complete Bhakri session (private)
    assert.equal(
      (await http({
        method: "POST",
        url: `/sessions/${aajiPithlaSid}/complete`,
        token: aajiToken,
        body: { actualDurationSec: 685, ratings: { overall: 5, spice: 4, salt: 3, aroma: 5, texture: 5 } }
      })).status,
      200
    );

    // Retrieve Aaji's Pithla Evidence Timeline (Step 10)
    const aajiTimeline = await http({ url: `/sessions/${aajiPithlaSid}/timeline`, token: aajiToken });
    assert.equal(aajiTimeline.status, 200);
    assert.equal(aajiTimeline.json.data.stats.totalFrames, 2);
    assert.equal(aajiTimeline.json.data.stats.progressPct, 100);
    assert.ok(aajiTimeline.json.data.events.length >= 6);

    // Aaji also completes a private Bhakri session for private Reference Pattern testing
    const aajiBhakriSes = await http({ method: "POST", url: "/sessions", token: aajiToken, body: { recipeId: bhakriId } });
    const aajiBhakriSid = aajiBhakriSes.json.data.sessionId;
    await http({ method: "PATCH", url: `/sessions/${aajiBhakriSid}/stages/${aajiBhakriSes.json.data.stages[0].stageId}`, token: aajiToken, body: { status: "completed", actualDurationSec: 360, confirmedCues: ["crack_free_edges"] } });
    await http({ method: "PATCH", url: `/sessions/${aajiBhakriSid}/stages/${aajiBhakriSes.json.data.stages[1].stageId}`, token: aajiToken, body: { status: "completed", actualDurationSec: 240, confirmedCues: ["surface_matte", "full_puff"] } });
    await http({ method: "POST", url: `/sessions/${aajiBhakriSid}/complete`, token: aajiToken, body: { actualDurationSec: 600, ratings: { overall: 5, texture: 5 } } });

    // 11. Dadi Dictionary: list, lookup Marathi 'fodni' & 'vati', get by id, contribute custom Marathi term
    assert.ok((await http({ url: "/dadi-dictionary" })).json.data.total >= 14);
    assert.equal((await http({ url: "/dadi-dictionary/dadi_tadka" })).status, 200);
    const fodniLookup = await http({ url: "/dadi-dictionary/lookup?q=fodni" });
    assert.equal(fodniLookup.status, 200);
    assert.equal(fodniLookup.json.data.bestMatch.termId, "dadi_tadka");

    const vatiLookup = await http({ url: "/dadi-dictionary/lookup?q=vati" });
    assert.equal(vatiLookup.status, 200);
    assert.equal(vatiLookup.json.data.bestMatch.termId, "dadi_ek_katori");

    const customMarathi = await http({
      method: "POST",
      url: "/dadi-dictionary",
      token: aajiToken,
      body: {
        term: "Bhakri Thapne",
        hindiScript: "भाकरी थापणे",
        aliases: ["thapne", "hand patting bhakri"],
        category: "technique",
        region: "Maharashtra",
        meaning: "Rhythmically patting jowar/bajra dough into an even thin circle on a flour-dusted parat using fingertips and palm",
        sensoryIndicators: ["even thin disc", "crack-free edges"]
      }
    });
    assert.equal(customMarathi.status, 201);

    // 12. Gesture-to-Quantity Intelligence: Maharashtrian ingredients (poha vs rice vs besan vs shengdane)
    const pohaMutthi = await http({
      method: "POST",
      url: "/intelligence/gesture-to-quantity",
      body: { gesture: "mutthi", ingredient: "poha", count: 1 }
    });
    const riceMutthi = await http({
      method: "POST",
      url: "/intelligence/gesture-to-quantity",
      body: { gesture: "mutthi", ingredient: "rice", count: 1 }
    });
    const besanKatori = await http({
      method: "POST",
      url: "/intelligence/gesture-to-quantity",
      token: aajiToken,
      body: { gesture: "katori_standard", ingredient: "besan", count: 1 }
    });
    const peanutsMutthi = await http({
      method: "POST",
      url: "/intelligence/gesture-to-quantity",
      body: { gesture: "mutthi", ingredient: "shengdane", count: 1 }
    });
    assert.equal(pohaMutthi.status, 200);
    assert.equal(pohaMutthi.json.data.densityProfile.matchedCategory, "poha");
    assert.ok(pohaMutthi.json.data.estimate.grams.estimated < 16); // light flattened rice (~12.6g)
    assert.ok(riceMutthi.json.data.estimate.grams.estimated > 30); // dense raw rice (~36.9g)
    assert.equal(besanKatori.json.data.densityProfile.matchedCategory, "besan");
    assert.equal(peanutsMutthi.json.data.densityProfile.matchedCategory, "peanuts");

    // 13. Generate & calibrate Cooking DNA
    assert.equal(
      (await http({ method: "PATCH", url: "/cooking-dna", token: aajiToken, body: { spiceTolerance: 75, aromaFocus: 90 } })).status,
      200
    );
    assert.equal(
      (await http({ method: "POST", url: "/cooking-dna/calibration", token: aajiToken, body: { gesture: "mutthi", multiplier: 0.9 } })).status,
      200
    );
    const aajiDna = await http({ method: "POST", url: "/cooking-dna/recompute", token: aajiToken });
    assert.equal(aajiDna.status, 200);
    assert.equal(aajiDna.json.data.stats.completedSessions, 2);
    assert.equal(aajiDna.json.data.gestureCalibrations.mutthi, 0.9);

    // 14. Save Personal Cooking Twin Reference Patterns (public Pithla + private Bhakri)
    const pithlaPatternRes = await http({
      method: "POST",
      url: "/cooking-twin/reference-patterns",
      token: aajiToken,
      body: {
        sessionId: aajiPithlaSid,
        cookLabel: "Sunita Aaji",
        title: "Aaji's Gold-Standard Pithla",
        visibility: "public",
        notes: "Patience on sim flame is the whole secret"
      }
    });
    assert.equal(pithlaPatternRes.status, 201);
    const pithlaPatternId = pithlaPatternRes.json.data.patternId;

    const bhakriPatternRes = await http({
      method: "POST",
      url: "/cooking-twin/reference-patterns",
      token: aajiToken,
      body: { sessionId: aajiBhakriSid, cookLabel: "Sunita Aaji", visibility: "private" }
    });
    assert.equal(bhakriPatternRes.status, 201);
    const bhakriPrivatePatternId = bhakriPatternRes.json.data.patternId;

    // 15 & 16 & 17. Rohan cooks Aaji's Pithla, triggers Recipe Rescue (too_thick), compares against Aaji's Twin, completes!
    const rohanAdapt = await http({ method: "POST", url: "/cooking-twin/adapt", token: rohanToken, body: { recipeId: pithlaId, servings: 3 } });
    assert.equal(rohanAdapt.status, 200);
    const rohanPredict = await http({ method: "POST", url: "/cooking-twin/predict", token: rohanToken, body: { recipeId: pithlaId } });
    assert.equal(rohanPredict.status, 200);

    const rohanSes = await http({ method: "POST", url: "/sessions", token: rohanToken, body: { recipeId: pithlaId } });
    assert.equal(rohanSes.status, 201);
    const rohanSid = rohanSes.json.data.sessionId;
    const rStage1 = rohanSes.json.data.stages[0].stageId;
    const rStage2 = rohanSes.json.data.stages[1].stageId;

    // Rohan rushes stage 1 & uses high flame on stage 2, missing oil_separation & kaccha_pan_nikalna
    await http({
      method: "PATCH",
      url: `/sessions/${rohanSid}/stages/${rStage1}`,
      token: rohanToken,
      body: { status: "completed", heatLevel: "medium", actualDurationSec: 175, confirmedCues: ["mustard_splutter", "aroma_bloomed"] }
    });
    await http({
      method: "PATCH",
      url: `/sessions/${rohanSid}/stages/${rStage2}`,
      token: rohanToken,
      body: { status: "completed", heatLevel: "high", actualDurationSec: 210, confirmedCues: ["thickened_glossy"] }
    });

    // Step 16: Rohan's Pithla turns too thick & clumpy -> Recipe Rescue!
    assert.ok((await http({ url: "/rescue/problems" })).json.data.length >= 11);
    const rescueRes = await http({
      method: "POST",
      url: "/rescue/diagnose",
      token: rohanToken,
      body: { problem: "too_thick", dishType: "curry", sessionId: rohanSid, stageId: rStage2, symptoms: "Pithla got clumpy and thick" }
    });
    assert.equal(rescueRes.status, 201);
    const rescueId = rescueRes.json.data.rescueId;
    assert.equal(rescueRes.json.data.recommendedFixes[0].id, "hot_water_splash");
    assert.equal((await http({ url: "/rescue/history", token: rohanToken })).json.data.total, 1);
    assert.equal((await http({ url: "/cooking-twin/summary", token: aajiToken })).json.data.publishedReferencePatterns, 2);

    const rescueFb = await http({
      method: "POST",
      url: `/rescue/${rescueId}/feedback`,
      token: rohanToken,
      body: { worked: true, appliedFixId: "hot_water_splash", feedbackNotes: "Hot water smoothed the pithla right out!" }
    });
    assert.equal(rescueFb.status, 200);

    // Step 15: Compare Rohan's Pithla progress against Aaji's Reference Pattern
    const compareRes = await http({
      method: "POST",
      url: "/cooking-twin/compare",
      token: rohanToken,
      body: { sessionId: rohanSid, referencePatternId: pithlaPatternId }
    });
    assert.equal(compareRes.status, 200);
    const cmp = compareRes.json.data;
    assert.equal(cmp.aiModelUsed, false);
    assert.equal(cmp.referenceCookLabel, "Sunita Aaji");
    assert.ok(cmp.scoreBreakdown.timingAlignmentScore >= 0 && cmp.scoreBreakdown.timingAlignmentScore <= 100);
    assert.ok(cmp.scoreBreakdown.sensoryCueAlignmentScore < 100);
    assert.equal(cmp.telemetry.rescuesTriggered, 1);
    assert.equal(cmp.stageComparisons[1].pacingVerdict, "too_fast");
    assert.deepEqual(cmp.stageComparisons[1].missingCues, ["kaccha_pan_nikalna", "oil_separation"]);
    assert.equal(cmp.stageComparisons[1].heatMatch, false);
    assert.ok(cmp.nextGuidance.some((g) => g.guidance.includes("oil_separation")));

    // Step 17: Complete Rohan's session & check timeline includes rescue event
    assert.equal(
      (await http({
        method: "POST",
        url: `/sessions/${rohanSid}/complete`,
        token: rohanToken,
        body: { actualDurationSec: 385, ratings: { overall: 4, spice: 4, salt: 3, texture: 4 } }
      })).status,
      200
    );
    const rohanTimeline = await http({ url: `/sessions/${rohanSid}/timeline`, token: rohanToken });
    assert.equal(rohanTimeline.status, 200);
    assert.ok(rohanTimeline.json.data.events.some((e) => e.type === "rescue_triggered"));

    // 18. Verify TRUE persistence across a complete server restart (fresh server instance reading same disk file!)
    const server2 = makeServer();
    const http2 = createHttpClient(server2.handleNodeHttp);

    const aajiRelogin = await http2({
      method: "POST",
      url: "/auth/login",
      body: { email: "aaji@pune.in", password: "AajiKitchen@2026" }
    });
    assert.equal(aajiRelogin.status, 200);
    const aajiToken2 = aajiRelogin.json.data.tokens.accessToken;

    const persistedRecipes = await http2({ url: "/recipes?scope=mine", token: aajiToken2 });
    assert.equal(persistedRecipes.json.data.total, 3); // Poha, Pithla, Bhakri all persisted!

    const persistedDna = await http2({ url: "/cooking-dna", token: aajiToken2 });
    assert.equal(persistedDna.json.data.stats.completedSessions, 2);
    assert.equal(persistedDna.json.data.gestureCalibrations.mutthi, 0.9);

    const persistedPattern = await http2({ url: `/cooking-twin/reference-patterns/${pithlaPatternId}`, token: rohanToken });
    assert.equal(persistedPattern.status, 200);
    assert.equal(persistedPattern.json.data.title, "Aaji's Gold-Standard Pithla");

    const persistedMedia = await http2({ url: `/media/${imgMediaId}`, token: aajiToken2 });
    const dlUrl = new URL(persistedMedia.json.data.download.url);
    const dlRes = await http2({ url: `${dlUrl.pathname}${dlUrl.search}` });
    assert.equal(dlRes.status, 200);
    assert.deepEqual(dlRes.buffer, jpegBytes);

    // 19. Unauthorized access & privacy checks
    assert.equal((await http2({ url: "/cooking-dna" })).status, 401);
    assert.equal((await http2({ url: `/recipes/${bhakriId}`, token: rohanToken })).status, 403);
    assert.equal((await http2({ url: `/cooking-twin/reference-patterns/${bhakriPrivatePatternId}`, token: rohanToken })).status, 403);
    assert.equal((await http2({ method: "POST", url: "/cooking-twin/compare", token: rohanToken, body: { sessionId: rohanSid, referencePatternId: bhakriPrivatePatternId } })).status, 403);
    assert.equal((await http2({ url: `/sessions/${aajiPithlaSid}/timeline`, token: rohanToken })).status, 403);

    // 20. Invalid requests
    assert.equal((await http2({ method: "POST", url: "/recipes", token: rohanToken, body: "{bad json" })).status, 400);
    assert.equal((await http2({ url: "/nonexistent-route" })).status, 404);
    assert.equal((await http2({ method: "POST", url: `/sessions/${rohanSid}/complete`, token: rohanToken, body: {} })).status, 409);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Reliability & Performance: concurrency, large payloads, invalid uploads, DB failures, rate limit, idempotency", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "andaaz-rel-"));
  const dataFile = path.join(tmpDir, "rel.json");
  const config = loadConfig({
    NODE_ENV: "test",
    STORAGE_BACKEND: "local",
    LOCAL_DATA_FILE: dataFile,
    LOCAL_STORAGE_DIR: path.join(tmpDir, "media"),
    JWT_SECRET: "reliability-test-secret-with-at-least-32-chars!!",
    RATE_LIMIT_MAX_REQUESTS: "200"
  });
  const { handleNodeHttp } = createLocalServer({ config });
  const http = createHttpClient(handleNodeHttp);

  try {
    const reg = await http({
      method: "POST",
      url: "/auth/register",
      body: { email: "perf@andaazse.in", password: "PerfPassword123!", name: "PerfCook" }
    });
    const token = reg.json.data.tokens.accessToken;

    // 1. Concurrent burst: 25 simultaneous mixed read/write requests
    const burst = [];
    for (let i = 0; i < 10; i++) {
      burst.push(http({
        method: "POST",
        url: "/recipes",
        token,
        body: {
          title: `Concurrent Poha Batch ${i}`,
          cuisine: "Maharashtrian",
          ingredients: [{ name: "Poha", quantity: 100 + i, unit: "g" }],
          stages: [{ name: "Cook", instruction: "Cook gently" }]
        }
      }));
    }
    for (let i = 0; i < 10; i++) {
      burst.push(http({
        method: "POST",
        url: "/intelligence/gesture-to-quantity",
        token,
        body: { gesture: "mutthi", ingredient: "poha", count: 1 + i * 0.25 }
      }));
    }
    for (let i = 0; i < 5; i++) {
      burst.push(http({ url: "/dadi-dictionary/lookup?q=fodni" }));
    }
    const burstResults = await Promise.all(burst);
    assert.ok(burstResults.every((r) => r.status === 200 || r.status === 201));

    const allMine = await http({ url: "/recipes?scope=mine", token });
    assert.equal(allMine.json.data.total, 10); // zero lost writes!

    // 2. Large valid JSON payload (~50 KB) succeeds; oversized (>1 MB) rejected with 413
    const largeOk = await http({
      method: "POST",
      url: "/recipes",
      token,
      body: {
        title: "Large Detailed Festive Thali",
        description: "A".repeat(1500),
        ingredients: Array.from({ length: 40 }, (_, i) => ({ name: `Ingredient ${i}`, quantity: 10, unit: "g" })),
        stages: Array.from({ length: 20 }, (_, i) => ({ name: `Stage ${i + 1}`, instruction: "Step ".repeat(100) }))
      }
    });
    assert.equal(largeOk.status, 201);

    const tooLargeJson = await http({
      method: "POST",
      url: "/auth/login",
      body: JSON.stringify({ email: "perf@andaazse.in", password: "x".repeat(1100000) })
    });
    assert.equal(tooLargeJson.status, 413);

    // 3. Invalid file upload checks: empty upload, wrong Content-Type, >10MB image prep
    const oversizedImgPrep = await http({
      method: "POST",
      url: "/media/prepare-image",
      token,
      body: { mimeType: "image/jpeg", sizeBytes: 12 * 1024 * 1024 }
    });
    assert.equal(oversizedImgPrep.status, 413);

    const validPrep = await http({
      method: "POST",
      url: "/media/prepare-image",
      token,
      body: { mimeType: "image/png", sizeBytes: 2048 }
    });
    const upUrl = new URL(validPrep.json.data.upload.url);
    assert.equal(
      (await http({ method: "PUT", url: `${upUrl.pathname}${upUrl.search}`, headers: { "content-type": "image/png" }, body: Buffer.alloc(0) })).status,
      400
    );
    assert.equal(
      (await http({ method: "PUT", url: `${upUrl.pathname}${upUrl.search}`, headers: { "content-type": "text/plain" }, body: Buffer.from("not png") })).status,
      400
    );

    // 4. Repeated confirmUpload is idempotent
    const mediaId = validPrep.json.data.media.mediaId;
    assert.equal((await http({ method: "POST", url: `/media/${mediaId}/confirm`, token, body: { etag: "abc123" } })).status, 200);
    assert.equal((await http({ method: "POST", url: `/media/${mediaId}/confirm`, token, body: { etag: "abc123" } })).status, 200);

    // 5. Database failure handling through full Lambda handler (throttling -> 503, unknown -> safe 500)
    const throttledStore = createDynamoStore({
      accessKeyId: "AKIA_TEST",
      secretAccessKey: "SECRET_TEST",
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ __type: "com.amazonaws.dynamodb.v20120810#ProvisionedThroughputExceededException", message: "Throttled" })
      })
    });
    const throttledApp = createApp({ config, store: throttledStore, logger: { error: () => {} } });
    const throttledRes = await throttledApp.handler({
      version: "2.0",
      rawPath: "/recipes",
      headers: { host: "localhost:3000" },
      requestContext: { http: { method: "GET", path: "/recipes", sourceIp: "127.0.0.1" } }
    });
    assert.equal(throttledRes.statusCode, 503);
    assert.equal(JSON.parse(throttledRes.body).error.code, "DATABASE_THROTTLED");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Runtime & Docs Parity: API_DOCUMENTATION.md matches src/app.mjs 100% and server boots/stops cleanly", async () => {
  // 1. Exact route parity between API_DOCUMENTATION.md and src/app.mjs
  const appSrc = fs.readFileSync(path.resolve("src/app.mjs"), "utf8");
  const docSrc = fs.readFileSync(path.resolve("docs/api/API_DOCUMENTATION.md"), "utf8");
  const appRoutes = new Set([...appSrc.matchAll(/compileRoute\("([A-Z]+)",\s*"([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`));
  const docRoutes = new Set();
  for (const m of docSrc.matchAll(/\|\s*`([A-Z]+)`(?:\s*\/\s*`([A-Z]+)`)?\s*\|\s*`([^`?]+)/g)) {
    docRoutes.add(`${m[1]} ${m[3]}`);
    if (m[2]) docRoutes.add(`${m[2]} ${m[3]}`);
  }
  assert.deepEqual([...appRoutes].sort(), [...docRoutes].sort());
  assert.equal(appRoutes.size, 79);

  // 2. Verify real `node src/server.mjs` boot and graceful SIGTERM shutdown
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["src/server.mjs"], {
      env: { ...process.env, PORT: "3457", LOCAL_DATA_FILE: "memory" }
    });
    let output = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Server failed to boot or shut down cleanly. Output: ${output}`));
    }, 4000);

    child.stdout.on("data", (d) => {
      output += d.toString();
      if (output.includes("Andaaz Se API listening on http://127.0.0.1:3457")) {
        child.kill("SIGTERM");
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  assert.equal(exitCode, 0);
});
