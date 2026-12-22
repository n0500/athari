import { doc, getDocFromServer, updateDoc } from "firebase/firestore";
import { requireDb } from "@/lib/firebase";
import { getStoredDriveToken } from "@/lib/auth";
import {
  newlyAddedPermissions,
  publishPortfolioFiles,
  revokePortfolioPermissions,
} from "@/lib/drive";
import { listUserEvidence } from "@/lib/firestore";
import { getProfessionalProfile } from "@/lib/professionalProfile";
import { getProfessionalDocuments, orderedDocuments } from "@/lib/professionalDocuments";
import {
  createOrUpdatePortfolioShare,
  forgetPermissions,
  getActivePortfolioShare,
} from "@/lib/portfolioShare";
import type { ShareDrivePermission, ShareEvidence } from "@/lib/portfolioShare";
import type {
  ApprovedClassification,
  EvidenceAttachment,
  EvidenceRecord,
} from "@/types/athari";

export function classificationsFor(item: EvidenceRecord): ApprovedClassification[] {
  const approved = item.approvedContent;
  if (!approved) return [];

  if (approved.classifications?.length) {
    return approved.classifications.slice(0, 3);
  }

  if (approved.elementId && approved.elementName) {
    return [
      {
        elementId: approved.elementId,
        elementName: approved.elementName,
        isPrimary: true,
        requirementIds: [],
      },
    ];
  }

  return [];
}

export function attachmentsFor(item: EvidenceRecord): EvidenceAttachment[] {
  if (item.attachments?.length) return item.attachments;
  return [
    {
      originalFileName: item.originalFileName,
      mimeType: item.mimeType,
      fileSize: item.fileSize,
      ...(item.driveFileId ? { driveFileId: item.driveFileId } : {}),
      ...(item.driveWebViewLink ? { driveWebViewLink: item.driveWebViewLink } : {}),
    },
  ];
}

export function shareEvidenceFor(items: EvidenceRecord[]): ShareEvidence[] {
  return items.map((item) => ({
    id: item.id,
    title: item.approvedContent?.title || item.originalFileName,
    description: item.approvedContent?.description || "",
    impact: item.approvedContent?.impact || "",
    highlight: item.approvedContent?.highlight || "",
    classifications: classificationsFor(item).map((classification) => ({
      elementId: classification.elementId,
      elementName: classification.elementName,
      isPrimary: classification.isPrimary,
      requirementIds: classification.requirementIds ?? [],
    })),
    attachments: attachmentsFor(item).map((attachment) => ({
      originalFileName: attachment.originalFileName,
      mimeType: attachment.mimeType,
      ...(attachment.driveFileId ? { driveFileId: attachment.driveFileId } : {}),
    })),
  }));
}

export type ShareRefreshStatus =
  /** No active share: nothing to keep in step. */
  | "no_share"
  /** The principal's link shows the current portfolio. */
  | "updated"
  /** New files need Google Drive access; the link was left as it was. */
  | "needs_drive";

export type ShareRefreshResult = {
  status: ShareRefreshStatus;
  shareId?: string;
  /** Drive access still to be withdrawn from files no longer shared. */
  revokePending?: boolean;
  /** Files not included because Drive denied access or no longer contains them. */
  failedFiles?: string[];
};

type WithAccess = EvidenceRecord & { approvalAccess?: ShareDrivePermission[] };

// A teacher may approve evidence long before creating a portfolio link.
// Keep provenance on the private record so a later revocation respects existing grants.
async function publishBeforeShare(uid:string, id:string, token?:string|null):Promise<ShareRefreshResult> {
  const ref = doc(requireDb(), "evidence", id);
  const snapshot = await getDocFromServer(ref);
  const item = snapshot.data() as WithAccess | undefined;
  if (!item || item.ownerUid !== uid || item.status !== "approved") throw Error("NOT_APPROVED");
  const ids = attachmentsFor(item).flatMap(a => a.driveFileId ? [a.driveFileId] : []);
  if (!ids.length) return { status:"no_share" };
  if (!token) return { status:"needs_drive" };
  const prior = item.approvalAccess ?? [];
  const access = await publishPortfolioFiles(token, ids, prior);
  try {
    await updateDoc(ref, { approvalAccess: access });
  } catch (error) {
    await revokePortfolioPermissions(token, newlyAddedPermissions(access,prior)).catch(()=>undefined);
    throw error;
  }
  return { status:"no_share" };
}

/**
 * Rebuilds the principal's shared copy from the current approved evidence,
 * professional identity and professional documents.
 *
 * - Without `create`, it only updates an existing active share.
 * - Files already shared keep their access; only new files are published
 *   (all files are re-checked when `fullCheck` is set, e.g. the manual button).
 * - A token is needed only for new files or to withdraw access. Without one,
 *   access to removed files stays recorded and is withdrawn on a later update.
 */
export async function refreshPortfolioShare(
  uid: string,
  options: {
    token?: string | null;
    create?: boolean;
    fullCheck?: boolean;
    approvedId?: string;
    fallbackName?: string;
  } = {}
): Promise<ShareRefreshResult> {
  const current = await getActivePortfolioShare(uid);
  if (!current && !options.create) {
    if (options.approvedId) return publishBeforeShare(uid, options.approvedId, options.token ?? getStoredDriveToken());
    return { status: "no_share" };
  }

  // Read everything first. A failed read must never drop content from the link.
  const [all, profile, documents] = await Promise.all([
    listUserEvidence(uid),
    getProfessionalProfile(uid),
    getProfessionalDocuments(uid).then(orderedDocuments),
  ]);

  const approved: EvidenceRecord[] = all.filter((item) => item.status === "approved");
  const target = approved.find(item => item.id === options.approvedId);
  if (options.approvedId && !target) throw Error("NOT_APPROVED");
  const verify = new Set(target ? attachmentsFor(target).map(a => a.driveFileId) : []);
  const evidence = shareEvidenceFor(approved);
  const fileIds: string[] = [
    ...new Set<string>(
      approved
        .flatMap((item) => attachmentsFor(item).map((attachment) => attachment.driveFileId))
        .concat(documents.map((entry: { driveFileId: string }) => entry.driveFileId))
        .filter((value): value is string => Boolean(value))
    ),
  ];
  const wanted = new Set(fileIds);

  const previous: ShareDrivePermission[] = current?.drivePermissions ?? [];
  const alreadyShared = new Set(previous.map((entry) => entry.driveFileId));
  const tracked = [...previous, ...approved.flatMap(item => (item as WithAccess).approvalAccess ?? [])];
  const toPublish = options.fullCheck || options.create ? fileIds :
    fileIds.filter(id => verify.has(id) || !alreadyShared.has(id));

  const token = options.token ?? getStoredDriveToken();
  if (toPublish.length && !token) return { status: "needs_drive", shareId: current?.id };

  const published: ShareDrivePermission[] = [];
  const failedIds = new Set<string>();
  try {
    for (const fileId of toPublish) {
      try {
        published.push(...await publishPortfolioFiles(token!, [fileId], tracked));
      } catch (error) {
        const code = error instanceof Error ? error.message : "";
        // A single inaccessible or deleted file must not block an existing link.
        // Authentication, rate limits and service failures still abort safely.
        if (!current || !["DRIVE_ERROR_403", "DRIVE_ERROR_404", "UNSAFE_ATTACHMENT"].includes(code)) throw error;
        failedIds.add(fileId);
      }
    }
  } catch (error) {
    if (token) await revokePortfolioPermissions(token, newlyAddedPermissions(published, tracked)).catch(() => undefined);
    throw error;
  }
  const failedFiles = [...new Set([
    ...evidence.flatMap((item) => item.attachments
      .filter((attachment) => attachment.driveFileId && failedIds.has(attachment.driveFileId))
      .map((attachment) => attachment.originalFileName || item.title || "مرفق")),
    ...documents.filter((entry) => failedIds.has(entry.driveFileId))
      .map((entry) => entry.originalFileName || entry.label || "وثيقة"),
  ])];
  const shareableEvidence = evidence.map((item) => ({
    ...item,
    attachments: item.attachments.filter((attachment) =>
      !attachment.driveFileId || !failedIds.has(attachment.driveFileId) || alreadyShared.has(attachment.driveFileId)
    ),
  }));
  const shareableDocuments = documents.filter((entry) =>
    !failedIds.has(entry.driveFileId) || alreadyShared.has(entry.driveFileId)
  );
  const publishedIds = new Set(published.map((entry) => entry.driveFileId));
  const kept = previous.filter(
    (entry) => wanted.has(entry.driveFileId) && !publishedIds.has(entry.driveFileId)
  );
  const removed = previous.filter((entry) => !wanted.has(entry.driveFileId));

  let share: { id: string };
  try {
    share = await createOrUpdatePortfolioShare({
      uid,
      ownerDisplayName:
        profile?.fullName || options.fallbackName || current?.ownerDisplayName || "صاحبة الملف",
      academicYear: process.env.NEXT_PUBLIC_ATHARI_ACADEMIC_YEAR || "1448هـ",
      evidence: shareableEvidence,
      drivePermissions: [...kept, ...published, ...removed],
      ...(profile ? { professionalProfile: profile } : {}),
      documents: shareableDocuments.map((entry) => ({
        kind: entry.kind,
        label: entry.label,
        originalFileName: entry.originalFileName,
        mimeType: entry.mimeType,
        driveFileId: entry.driveFileId,
      })),
    });
  } catch (error) {
    if (token) {
      await revokePortfolioPermissions(token, newlyAddedPermissions(published, tracked)).catch(
        () => undefined
      );
    }
    throw error;
  }

  let revokePending = false;
  if (removed.length) {
    if (token) {
      try {
        await revokePortfolioPermissions(token, removed);
        await forgetPermissions(share.id, removed);
      } catch {
        revokePending = true; // Still recorded on the share; the next update retries.
      }
    } else {
      revokePending = true;
    }
  }

  return { status: "updated", shareId: share.id, revokePending, failedFiles };
}

/** Formal Arabic note for a refresh that could not reach the principal's link. */
export const SHARE_NEEDS_UPDATE_MESSAGE =
  "تعذّر إكمال التحقق من مشاركة المرفقات. أعيدي اعتماد الشاهد أو اختاري «تحديث المشاركة» إذا كان لديك رابط قائم.";

/**
 * Keeps the principal's link in step after a change, without ever blocking
 * the change itself. Returns a note to show only when something is left to do.
 */
export async function autoRefreshShare(uid: string, token?: string | null, approvedId?: string): Promise<string> {
  try {
    const result = await refreshPortfolioShare(uid, { token, approvedId });
    return result.status === "needs_drive" || result.failedFiles?.length || result.revokePending
      ? SHARE_NEEDS_UPDATE_MESSAGE : "";
  } catch {
    return SHARE_NEEDS_UPDATE_MESSAGE;
  }
}
