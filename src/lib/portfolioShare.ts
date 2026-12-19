import {
  deleteField,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { requireDb } from "@/lib/firebase";
import type { ProfessionalProfile } from "@/types/athari";
import { normalizeProfessionalProfile } from "@/lib/professionalProfile";
import { readPublicShareDocument } from "@/lib/publicShareRead";

export type ShareClassification = {
  elementId: string;
  elementName: string;
  isPrimary: boolean;
  requirementIds?: string[];
};

export type ShareAttachment = {
  originalFileName: string;
  mimeType: string;
  driveFileId?: string;
};

export type ShareEvidence = {
  id: string;
  title: string;
  description: string;
  impact: string;
  highlight?: string;
  classifications: ShareClassification[];
  attachments: ShareAttachment[];
};

/** A professional document (license, timetable…) the teacher chose to show. */
export type ShareDocument = {
  kind: string;
  label: string;
  originalFileName: string;
  mimeType: string;
  driveFileId: string;
};

export type ShareDrivePermission = {
  driveFileId: string;
  permissionId: string;
  createdByAthari: boolean;
};

export type PortfolioShare = {
  id: string;
  ownerUid: string;
  ownerDisplayName: string;
  academicYear: string;
  active: boolean;
  version?: import('firebase/firestore').Timestamp;
  evidence: ShareEvidence[];
  drivePermissions: ShareDrivePermission[];
  professionalProfile?: ProfessionalProfile;
  documents: ShareDocument[];
};

function normalizeShareDocuments(value: unknown): ShareDocument[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    .map((raw) => ({
      kind: typeof raw.kind === "string" ? raw.kind : "other",
      label: typeof raw.label === "string" ? raw.label : "وثيقة",
      originalFileName: typeof raw.originalFileName === "string" ? raw.originalFileName : "",
      mimeType: typeof raw.mimeType === "string" ? raw.mimeType : "",
      driveFileId: typeof raw.driveFileId === "string" ? raw.driveFileId : "",
    }))
    .filter((entry) => entry.driveFileId)
    .slice(0, 10);
}

export function randomToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function normalizeShare(id: string, value: unknown): PortfolioShare | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.ownerUid !== "string") return null;

  return {
    id,
    ownerUid: raw.ownerUid,
    ownerDisplayName:
      typeof raw.ownerDisplayName === "string"
        ? raw.ownerDisplayName
        : "صاحبة الملف",
    academicYear:
      typeof raw.academicYear === "string" ? raw.academicYear : "",
    active: raw.active === true,
    version: raw.updatedAt as PortfolioShare['version'],
    evidence: Array.isArray(raw.evidence)
      ? (raw.evidence as ShareEvidence[])
      : [],
    drivePermissions: Array.isArray(raw.drivePermissions)
      ? (raw.drivePermissions as ShareDrivePermission[])
      : [],
    professionalProfile:
      raw.professionalProfile && typeof raw.professionalProfile === "object"
        ? normalizeProfessionalProfile(raw.professionalProfile)
        : undefined,
    documents: normalizeShareDocuments(raw.documents),
  };
}

export async function getActivePortfolioShare(uid: string) {
  const userSnap = await getDoc(doc(requireDb(), "users", uid));
  if (!userSnap.exists()) return null;

  const shareId = userSnap.data().activePortfolioShareId;
  if (typeof shareId !== "string" || !shareId) return null;

  const shareSnap = await getDoc(doc(requireDb(), "publicShares", shareId));
  if (!shareSnap.exists()) return null;

  const share = normalizeShare(shareSnap.id, shareSnap.data());
  return share?.active ? share : null;
}

export async function createOrUpdatePortfolioShare(input: {
  uid: string;
  ownerDisplayName: string;
  academicYear: string;
  evidence: ShareEvidence[];
  drivePermissions: ShareDrivePermission[];
  professionalProfile?: ProfessionalProfile;
  documents?: ShareDocument[];
}) {
  const current = await getActivePortfolioShare(input.uid);
  const shareId = current?.id ?? randomToken();

  const db = requireDb();
  const batch = writeBatch(db);
  batch.set(doc(db, "publicShares", shareId), {
    ownerUid: input.uid,
    ownerDisplayName: input.ownerDisplayName || "صاحبة الملف",
    academicYear: input.academicYear,
    active: true,
    evidence: input.evidence,
    drivePermissions: input.drivePermissions,
    documents: normalizeShareDocuments(input.documents ?? []),
    ...(input.professionalProfile
      ? { professionalProfile: normalizeProfessionalProfile(input.professionalProfile) }
      : {}),
    updatedAt: serverTimestamp(),
    ...(current ? {} : { createdAt: serverTimestamp() }),
  });

  batch.set(
    doc(db, "users", input.uid),
    {
      activePortfolioShareId: shareId,
      activePortfolioShareUpdatedAt: serverTimestamp(),
    },
    { merge: true }
  );

  await batch.commit();
  return { id: shareId };
}

export async function updatePortfolioShareDocuments(
  shareId: string,
  documents: ShareDocument[],
  drivePermissions: ShareDrivePermission[]
) {
  if (!shareId) return;
  await updateDoc(doc(requireDb(), "publicShares", shareId), {
    documents: normalizeShareDocuments(documents),
    drivePermissions,
    updatedAt: serverTimestamp(),
  });
}

export async function revokePortfolioShare(uid: string, shareId: string) {
  await updateDoc(doc(requireDb(), "publicShares", shareId), {
    active: false,
    revokedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(
    doc(requireDb(), "users", uid),
    {
      activePortfolioShareId: deleteField(),
      activePortfolioShareUpdatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function getPublicPortfolioShare(token: string) {
  if (!token) return null;
  const projectId = requireDb().app.options.projectId;
  if (!projectId) throw new Error("FIREBASE_NOT_CONFIGURED");
  const data = await readPublicShareDocument(projectId, token);
  const share = normalizeShare(token, data);
  return share?.active ? share : null;
}

export async function pruneActiveShare(uid: string, approvedIds: Set<string>) {
  const share = await getActivePortfolioShare(uid);
  if (!share) return { shareId: "", changed: false, dropped: [] as ShareDrivePermission[] };

  const evidence = share.evidence.filter((item) => approvedIds.has(item.id));
  if (evidence.length === share.evidence.length) {
    return { shareId: share.id, changed: false, dropped: [] as ShareDrivePermission[] };
  }

  const stillUsed = new Set([
    ...evidence.flatMap((item) =>
      item.attachments
        .map((attachment) => attachment.driveFileId)
        .filter((value): value is string => Boolean(value))
    ),
    // Professional documents stay shared even when evidence is pruned.
    ...share.documents.map((entry) => entry.driveFileId),
  ]);

  await updateDoc(doc(requireDb(), "publicShares", share.id), {
    evidence,
    updatedAt: serverTimestamp(),
  });

  return {
    shareId: share.id,
    changed: true,
    dropped: share.drivePermissions.filter(
      (permission) => !stillUsed.has(permission.driveFileId)
    ),
  };
}

export async function forgetPermissions(
  shareId: string,
  revoked: ShareDrivePermission[]
) {
  if (!shareId || !revoked.length) return;
  const snap = await getDoc(doc(requireDb(), "publicShares", shareId));
  if (!snap.exists()) return;
  const current = normalizeShare(snap.id, snap.data());
  if (!current) return;
  const gone = new Set(revoked.map((entry) => `${entry.driveFileId}|${entry.permissionId}`));
  await updateDoc(doc(requireDb(), "publicShares", shareId), {
    drivePermissions: current.drivePermissions.filter(
      (entry) => !gone.has(`${entry.driveFileId}|${entry.permissionId}`)
    ),
    updatedAt: serverTimestamp(),
  });
}
