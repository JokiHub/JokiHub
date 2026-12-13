import { cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

function normalizePrivateKey(key: string | undefined): string | undefined {
  if (!key) return undefined;
  let cleaned = key.trim();
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.slice(1, -1);
  }
  return cleaned.replace(/\\n/g, '\n');
}

function getOptionalCredential() {
  const rawJson = process.env['FIREBASE_SERVICE_ACCOUNT_JSON']?.trim();
  if (rawJson) {
    const parsed = JSON.parse(rawJson) as { project_id?: string; client_email?: string; private_key?: string };
    return cert({
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      privateKey: normalizePrivateKey(parsed.private_key),
    });
  }
  const projectId = process.env['FIREBASE_PROJECT_ID']?.trim();
  const clientEmail = process.env['FIREBASE_CLIENT_EMAIL']?.trim();
  const privateKey = normalizePrivateKey(process.env['FIREBASE_PRIVATE_KEY']);
  if (projectId && clientEmail && privateKey) {
    return cert({ projectId, clientEmail, privateKey });
  }
  return undefined;
}

const credential = getOptionalCredential();
const projectId = process.env['FIREBASE_PROJECT_ID']?.trim() || firebaseConfig.projectId;
const storageBucket = process.env['FIREBASE_STORAGE_BUCKET']?.trim() || firebaseConfig.storageBucket || undefined;

export const adminApp = getApps().length
  ? getApp()
  : initializeApp(
      credential
        ? { credential, projectId, storageBucket }
        : { projectId },
    );

export const adminAuth = getAuth(adminApp);
