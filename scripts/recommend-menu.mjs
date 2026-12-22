const API_BASE = "https://api.cloudflare.com/client/v4";
const GH_API = "https://api.github.com";
const TEXT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";

const requiredEnv = ["CF_ACCOUNT_ID", "CF_API_KEY", "GH_TOKEN", "GITHUB_REPOSITORY"];
for (const key of requiredEnv) {
  if (!process.env[key]) throw new Error(`필수 환경 변수가 설정되지 않았습니다: ${key}`);
}

const { CF_ACCOUNT_ID, CF_API_KEY, GH_TOKEN, GITHUB_REPOSITORY } = process.env;
const BRANCH = process.env.GITHUB_REF_NAME || "main";
const [owner, repo] = GITHUB_REPOSITORY.split("/");
if (!owner || !repo) throw new Error("GITHUB_REPOSITORY 형식이 올바르지 않습니다.");

const date = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());

async function request(url, options = {}, token) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`JSON 응답을 해석하지 못했습니다. HTTP ${response.status}`);
  }
  if (!response.ok || data.success === false) {
    const detail = data.errors?.map((e) => e.message).join("; ") || data.message || `HTTP ${response.status}`;
    throw new Error(detail);
  }
  return data;
}

async function runWorkersAI(model, payload) {
  const url = `${API_BASE}/accounts/${CF_ACCOUNT_ID}/ai/run/${model}`;
  return request(url, { method: "POST", body: JSON.stringify(payload) }, CF_API_KEY);
}

async function github(path, options = {}) {
  return request(`${GH_API}/repos/${GITHUB_REPOSITORY}${path}`, {
    ...options,
    headers: {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...(options.headers || {}),
    },
  }, GH_TOKEN);
}

function extractJson(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const cleaned = text.replace(/^\uFEFF/, "").replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("메뉴 추천 결과에서 JSON을 찾지 못했습니다.");
  return JSON.parse(cleaned.slice(start, end + 1));
}

async function recommendMenu() {
  const result = await runWorkersAI(TEXT_MODEL, {
    messages: [
      {
        role: "system",
        content: "당신은 한국의 저녁 식사 메뉴를 추천하는 전문 푸드 큐레이터입니다. 매일 색다르면서도 현실적으로 만들거나 주문할 수 있는 메뉴 하나를 추천하세요. 반드시 JSON 객체만 출력하세요. 필드는 name, subtitle, description, reason, ingredients, image_prompt 입니다. name은 메뉴명, subtitle은 한 줄 카피, description은 메뉴 소개, reason은 오늘 이 메뉴를 추천하는 이유, ingredients는 주요 재료 문자열 배열, image_prompt는 이미지 생성용 영어 프롬프트입니다. 이미지 프롬프트에는 음식만 단독으로 담긴 고급 푸드 매거진 사진, 자연스러운 조명, 식욕을 돋우는 플레이팅을 포함하고 글자나 워터마크는 넣지 마세요."
      },
      {
        role: "user",
        content: `오늘은 ${date}입니다. 한국에서 먹기 좋은 오늘의 저녁 메뉴 하나를 추천해 주세요. JSON 외의 텍스트는 출력하지 마세요.`
      }
    ],
    response_format: { type: "json_object" },
    max_tokens: 700,
    temperature: 0.85
  });

  const raw = result.result?.response ?? result.result;
  const menu = extractJson(raw);
  for (const field of ["name", "subtitle", "description", "reason", "image_prompt"]) {
    if (typeof menu[field] !== "string" || !menu[field].trim()) {
      throw new Error(`메뉴 추천 결과의 ${field} 필드가 비어 있습니다.`);
    }
  }
  if (!Array.isArray(menu.ingredients)) menu.ingredients = [];
  return menu;
}

async function generateImage(prompt) {
  const result = await runWorkersAI(IMAGE_MODEL, {
    prompt: `Professional editorial food photography, appetizing Korean dinner menu: ${prompt}. A beautifully styled real meal on a ceramic plate, warm natural window light, realistic texture, premium restaurant photography, 4:3 composition. No text, no logo, no watermark.`,
    steps: 4
  });
  const encoded = result.result?.image;
  if (typeof encoded !== "string" || !encoded.length) {
    throw new Error("Cloudflare 이미지 생성 결과에 Base64 이미지가 없습니다.");
  }
  return Buffer.from(encoded, "base64");
}

async function uploadImage(imageBuffer, path) {
  let sha;
  try {
    const existing = await github(`/contents/${path}?ref=${encodeURIComponent(BRANCH)}`);
    sha = existing.sha;
  } catch (error) {
    if (!String(error.message).includes("404") && !String(error.message).includes("Not Found")) throw error;
  }

  const body = {
    message: `chore: 오늘의 메뉴 이미지 추가 (${date})`,
    content: imageBuffer.toString("base64"),
    branch: BRANCH,
    ...(sha ? { sha } : {})
  };
  await github(`/contents/${path}`, {
    method: "PUT",
    body: JSON.stringify(body)
  });
}

async function publishIssue(menu, imagePath) {
  const title = `🍽️ 오늘의 저녁 메뉴 추천 - ${date}`;
  const imageUrl = `https://raw.githubusercontent.com/${GITHUB_REPOSITORY}/${encodeURIComponent(BRANCH)}/${imagePath}`;
  const ingredients = menu.ingredients.length
    ? menu.ingredients.map((item) => `- ${item}`).join("\n")
    : "- 취향에 맞게 준비해 주세요.";

  const body = [
    `![오늘의 메뉴: ${menu.name}](${imageUrl})`,
    "",
    `# ${menu.name}`,
    `> ${menu.subtitle}`,
    "",
    menu.description,
    "",
    "## 오늘 이 메뉴를 추천하는 이유",
    menu.reason,
    "",
    "## 주요 재료",
    ingredients,
    "",
    "---",
    `<sub>🤖 Cloudflare Workers AI · ${TEXT_MODEL} · ${IMAGE_MODEL}</sub>`,
    `<sub>📅 ${date} (Asia/Seoul) · GitHub Actions 자동 생성</sub>`
  ].join("\n");

  const existingIssues = await github(`/issues?state=all&per_page=100`);
  const existing = existingIssues.find((issue) => !issue.pull_request && issue.title === title);
  if (existing) {
    await github(`/issues/${existing.number}`, {
      method: "PATCH",
      body: JSON.stringify({ body, state: "open" })
    });
    console.log(`오늘의 메뉴 이슈를 갱신했습니다: #${existing.number}`);
    return;
  }

  const created = await github("/issues", {
    method: "POST",
    body: JSON.stringify({ title, body })
  });
  console.log(`오늘의 메뉴 이슈를 생성했습니다: #${created.number}`);
  console.log(created.html_url);
}

async function main() {
  console.log(`오늘의 메뉴 추천 시작: ${date} (Asia/Seoul)`);
  const menu = await recommendMenu();
  console.log(`추천 메뉴 생성 완료: ${menu.name}`);

  const image = await generateImage(menu.image_prompt);
  const imagePath = `assets/daily-menu/${date}.jpg`;
  await uploadImage(image, imagePath);
  console.log("메뉴 이미지 저장 완료");

  await publishIssue(menu, imagePath);
}

main().catch((error) => {
  console.error("오늘의 메뉴 생성에 실패했습니다:", error.message);
  process.exitCode = 1;
});
