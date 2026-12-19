import { doc, getDocFromServer, runTransaction, serverTimestamp, setDoc, Timestamp } from "firebase/firestore";
import { requireDb } from "./firebase";
import { randomToken } from "./portfolioShare";

export type Approval = { name: string; date: string };
export const validKey = (key: string) => /^[0-9a-f]{48}$/.test(key);
const link = (id: string) => doc(requireDb(), "publicShares", id, "private", "approval");
const receipt = (id: string, key: string) => doc(requireDb(), "publicShares", id, "receipts", key);

export async function ownerInvitation(id: string, create = false) {
  const db = requireDb();
  return runTransaction(db, async tx => {
    const share = (await tx.get(doc(db, "publicShares", id))).data();
    if (!share?.active || !(share.updatedAt instanceof Timestamp)) throw Error("Inactive");
    const existing = (await tx.get(link(id))).data();
    if (existing?.version?.isEqual(share.updatedAt)) {
      return { key: String(existing.key), version: share.updatedAt };
    }
    if (!create) return null;
    const next = { key: randomToken(), version: share.updatedAt };
    tx.set(link(id), next);
    return next;
  });
}

export async function cancelInvitation(id: string, key: string) {
  await runTransaction(requireDb(), async tx => {
    if ((await tx.get(link(id))).data()?.key !== key || (await tx.get(receipt(id, key))).exists()) throw Error("Changed");
    tx.delete(link(id));
  });
}

export async function readApproval(id: string, key: string, version: Timestamp): Promise<Approval | null> {
  if (!validKey(key)) throw Error("Invalid");
  const data = (await getDocFromServer(receipt(id, key))).data();
  if (!data) return null;
  if (!data.version.isEqual(version)) throw Error("Outdated");
  return { name: data.name, date: data.signedAt.toDate().toLocaleDateString("ar-SA-u-ca-gregory", {timeZone:"Asia/Riyadh"}) };
}

export async function approve(id: string, key: string, version: Timestamp, name: string) {
  if (!validKey(key) || name.trim().length < 3 || name.length > 80) throw Error("Invalid");
  await setDoc(receipt(id, key), { version, name: name.trim(), consent: true, signedAt: serverTimestamp() });
  return readApproval(id, key, version);
}
