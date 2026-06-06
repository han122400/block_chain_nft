import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PINATA_FILE_URL = "https://api.pinata.cloud/pinning/pinFileToIPFS";
const PINATA_JSON_URL = "https://api.pinata.cloud/pinning/pinJSONToIPFS";
const PINATA_V3_FILES_URL = "https://uploads.pinata.cloud/v3/files";

function readEnvValue(rawEnv: string, names: string[]) {
  const lines = rawEnv.split(/\r?\n/);

  for (const name of names) {
    const line = lines.find((entry) => {
      const separator = entry.indexOf("=");
      if (separator === -1) return false;
      return entry.slice(0, separator).trim() === name;
    });
    if (line) {
      return line.slice(line.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "");
    }
  }

  return "";
}

type PinataAuth =
  | { type: "jwt"; jwt: string }
  | { type: "keySecret"; apiKey: string; apiSecret: string };

async function readRawEnv() {
  try {
    return await readFile(join(process.cwd(), ".env"), "utf8");
  } catch {
    return "";
  }
}

async function getPinataAuth(): Promise<PinataAuth | null> {
  const rawEnv = await readRawEnv();
  const apiKey = process.env.PINATA_API_KEY || readEnvValue(rawEnv, ["PINATA_API_KEY", "API Key"]);
  const apiSecret =
    process.env.PINATA_API_SECRET || readEnvValue(rawEnv, ["PINATA_API_SECRET", "API Secret"]);
  const jwt =
    process.env.PINATA_JWT ||
    process.env.JWT ||
    readEnvValue(rawEnv, [
      "PINATA_JWT",
      "JWT",
      "JWT (secret access token)",
      "JWT_SECRET_ACCESS_TOKEN",
    ]);

  if (jwt) return { type: "jwt", jwt };
  if (apiKey && apiSecret) return { type: "keySecret", apiKey, apiSecret };
  return null;
}

function pinataHeaders(auth: PinataAuth): Record<string, string> {
  if (auth.type === "jwt") {
    return {
      Authorization: `Bearer ${auth.jwt}`,
    };
  }

  return {
    pinata_api_key: auth.apiKey,
    pinata_secret_api_key: auth.apiSecret,
  };
}

function toGatewayUrl(uri: string) {
  return uri.replace("ipfs://", "https://gateway.pinata.cloud/ipfs/");
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

async function uploadFileV3(file: File, jwt: string, name?: string) {
  const formData = new FormData();
  formData.append("network", "public");
  formData.append("file", file);
  if (name) formData.append("name", name);

  const response = await fetch(PINATA_V3_FILES_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${jwt}`,
    },
    body: formData,
  });

  const payload = await response.json();

  if (!response.ok) {
    throw new Error(
      payload?.error?.details ||
        payload?.error?.message ||
        payload?.error ||
        "Pinata V3 file upload failed",
    );
  }

  return `ipfs://${payload.data.cid}`;
}

async function uploadJsonV3(metadata: unknown, jwt: string) {
  const file = new File([JSON.stringify(metadata, null, 2)], "erc721-nft-metadata.json", {
    type: "application/json",
  });

  return uploadFileV3(file, jwt, "erc721-nft-metadata.json");
}

async function pinFile(file: File, auth: PinataAuth) {
  if (auth.type === "jwt") {
    try {
      return await uploadFileV3(file, auth.jwt, file.name);
    } catch (error) {
      if (!errorMessage(error).toLowerCase().includes("scope")) throw error;
    }
  }

  const formData = new FormData();
  formData.append("file", file);

  const response = await fetch(PINATA_FILE_URL, {
    method: "POST",
    headers: pinataHeaders(auth),
    body: formData,
  });

  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload?.error?.details || payload?.error || "Pinata file upload failed");
  }

  return `ipfs://${payload.IpfsHash}`;
}

async function pinJson(metadata: unknown, auth: PinataAuth) {
  if (auth.type === "jwt") {
    try {
      return await uploadJsonV3(metadata, auth.jwt);
    } catch (error) {
      if (!errorMessage(error).toLowerCase().includes("scope")) throw error;
    }
  }

  const response = await fetch(PINATA_JSON_URL, {
    method: "POST",
    headers: {
      ...pinataHeaders(auth),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      pinataContent: metadata,
      pinataMetadata: {
        name: "erc721-nft-metadata.json",
      },
    }),
  });

  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload?.error?.details || payload?.error || "Pinata metadata upload failed");
  }

  return `ipfs://${payload.IpfsHash}`;
}

export async function POST(request: Request) {
  try {
    const auth = await getPinataAuth();
    if (!auth) {
      return Response.json(
        {
          error:
            "Pinata 환경변수가 없습니다. .env에 PINATA_JWT 또는 PINATA_API_KEY/PINATA_API_SECRET을 넣어주세요.",
        },
        { status: 500 },
      );
    }

    const formData = await request.formData();
    const file = formData.get("file");
    const name = String(formData.get("name") || "").trim();
    const description = String(formData.get("description") || "").trim();
    const externalUrl = String(formData.get("externalUrl") || "").trim();

    if (!(file instanceof File)) {
      return Response.json({ error: "NFT 이미지 파일이 필요합니다." }, { status: 400 });
    }

    const imageUri = await pinFile(file, auth);
    const metadataUri = await pinJson(
      {
        name: name || file.name,
        description,
        image: imageUri,
        external_url: externalUrl || undefined,
      },
      auth,
    );

    return Response.json({
      imageUri,
      imageGatewayUrl: toGatewayUrl(imageUri),
      metadataUri,
      metadataGatewayUrl: toGatewayUrl(metadataUri),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Pinata error";
    return Response.json({ error: message }, { status: 500 });
  }
}
