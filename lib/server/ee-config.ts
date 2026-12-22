/** Earth Engine settings, checked without loading the (large) Earth Engine client. */
import { createPrivateKey } from "node:crypto";

export class ConfigError extends Error {}

export type EeKey = { client_email: string; private_key: string };

/** The service account key and project; throws ConfigError saying what is missing. */
export function readEeConfig(): { key: EeKey; project: string } {
  const raw = process.env.EE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new ConfigError("EE_SERVICE_ACCOUNT_JSON is not set");
  let key: EeKey;
  try {
    key = JSON.parse(raw);
  } catch {
    throw new ConfigError("EE_SERVICE_ACCOUNT_JSON is not valid JSON");
  }
  try {
    createPrivateKey(key.private_key);
  } catch {
    // otherwise surfaces as an opaque OpenSSL "DECODER routines::unsupported"
    throw new ConfigError(
      "EE_SERVICE_ACCOUNT_JSON has no usable private key (is it still the example value from .env.example?)",
    );
  }
  const project = process.env.EE_PROJECT;
  if (!project) throw new ConfigError("EE_PROJECT is not set");
  return { key, project };
}

export function eeConfigured(): boolean {
  try {
    readEeConfig();
    return true;
  } catch {
    return false;
  }
}
