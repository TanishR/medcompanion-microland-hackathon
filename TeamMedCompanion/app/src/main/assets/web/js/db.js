import { firebaseConfig } from "./firebase-config.js";

const FIREBASE_VERSION = "10.14.1";
const LOCAL_USER_KEY = "medcompanion_local_user";
const LOCAL_DATA_PREFIX = "medcompanion_local_data_";
const REFILL_SETTINGS_PREFIX = "medcompanion_refill_";

let auth = null;
let db = null;
let fbAuth = null;
let fbStore = null;
let useLocalFallback = false;
let initPromise = null;
const localAuthListeners = new Set();
const medicinesCache = new Map();
const medicinesUnsubs = new Map();
const doseLogsCache = new Map();
const doseLogsUnsubs = new Map();

function isPlaceholderConfig(cfg) {
  return !cfg?.apiKey || cfg.apiKey.startsWith("YOUR_") || !cfg?.projectId || cfg.projectId.startsWith("YOUR_");
}

function getLocalStore(uid) {
  try {
    const raw = localStorage.getItem(`${LOCAL_DATA_PREFIX}${uid}`);
    if (raw) return JSON.parse(raw);
  } catch {
    // Ignore parse errors
  }
  return { profile: { role: "patient", email: "" }, medicines: [], doseLogs: [] };
}

function saveLocalStore(uid, data) {
  localStorage.setItem(`${LOCAL_DATA_PREFIX}${uid}`, JSON.stringify(data));
}

function notifyLocalAuth(user) {
  for (const cb of localAuthListeners) {
    try {
      cb(user);
    } catch (err) {
      console.error("Auth listener error:", err);
    }
  }
}

export function isUsingLocalFallback() {
  return useLocalFallback;
}

export async function initDb() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (isPlaceholderConfig(firebaseConfig)) {
      useLocalFallback = true;
      return;
    }

    try {
      const [appMod, authMod, storeMod] = await Promise.all([
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`),
        import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-firestore.js`),
      ]);
      fbAuth = authMod;
      fbStore = storeMod;

      const app = appMod.initializeApp(firebaseConfig);
      auth = authMod.getAuth(app);
      db = storeMod.getFirestore(app);

      try {
        await storeMod.enableIndexedDbPersistence(db);
      } catch (err) {
        if (err.code !== "failed-precondition" && err.code !== "unimplemented") {
          console.warn("Firestore persistence warning:", err);
        }
      }
    } catch (err) {
      console.warn("Firebase CDN unavailable, using local offline store:", err);
      useLocalFallback = true;
    }
  })();
  return initPromise;
}

export function onAuthChanged(callback) {
  if (useLocalFallback || !auth) {
    localAuthListeners.add(callback);
    const saved = localStorage.getItem(LOCAL_USER_KEY);
    const user = saved ? JSON.parse(saved) : null;
    queueMicrotask(() => callback(user));
    return () => localAuthListeners.delete(callback);
  }
  return fbAuth.onAuthStateChanged(auth, callback);
}

export function getCurrentUser() {
  if (useLocalFallback || !auth) {
    const saved = localStorage.getItem(LOCAL_USER_KEY);
    return saved ? JSON.parse(saved) : null;
  }
  return auth.currentUser;
}

export async function signUp(email, password, role = "patient") {
  await initDb();
  if (useLocalFallback) {
    const uid = "local_" + btoa(email.toLowerCase()).replace(/[^a-zA-Z0-9]/g, "").slice(0, 16);
    const user = { uid, email };
    localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(user));
    const store = getLocalStore(uid);
    store.profile = { email, role, createdAt: new Date().toISOString() };
    saveLocalStore(uid, store);
    notifyLocalAuth(user);
    return user;
  }

  const cred = await fbAuth.createUserWithEmailAndPassword(auth, email, password);
  await fbStore.setDoc(fbStore.doc(db, "users", cred.user.uid), {
    email,
    role,
    createdAt: fbStore.serverTimestamp(),
  });
  return cred.user;
}

export async function signIn(email, password) {
  await initDb();
  if (useLocalFallback) {
    const uid = "local_" + btoa(email.toLowerCase()).replace(/[^a-zA-Z0-9]/g, "").slice(0, 16);
    const user = { uid, email };
    localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(user));
    const store = getLocalStore(uid);
    if (!store.profile?.email) {
      store.profile = { email, role: store.profile?.role || "patient" };
      saveLocalStore(uid, store);
    }
    notifyLocalAuth(user);
    return user;
  }

  const cred = await fbAuth.signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function signOutUser() {
  await initDb();
  for (const unsub of medicinesUnsubs.values()) {
    try { unsub(); } catch {}
  }
  for (const unsub of doseLogsUnsubs.values()) {
    try { unsub(); } catch {}
  }
  medicinesUnsubs.clear();
  medicinesCache.clear();
  doseLogsUnsubs.clear();
  doseLogsCache.clear();
  if (useLocalFallback || !auth) {
    localStorage.removeItem(LOCAL_USER_KEY);
    notifyLocalAuth(null);
    return;
  }
  await fbAuth.signOut(auth);
}

export async function getUserProfile(uid) {
  await initDb();
  if (useLocalFallback) {
    return getLocalStore(uid).profile || { role: "patient" };
  }
  try {
    const snap = await Promise.race([
      fbStore.getDoc(fbStore.doc(db, "users", uid)),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2500)),
    ]);
    return snap.exists() ? snap.data() : { role: "patient" };
  } catch {
    return { role: "patient" };
  }
}

export async function updateUserRole(uid, role) {
  await initDb();
  if (useLocalFallback) {
    const store = getLocalStore(uid);
    store.profile = { ...store.profile, role };
    saveLocalStore(uid, store);
    return;
  }
  await fbStore.setDoc(fbStore.doc(db, "users", uid), { role }, { merge: true });
}

export function subscribeMedicines(uid, onUpdate = null) {
  if (!uid || useLocalFallback || !db || !fbStore?.onSnapshot) {
    return () => {};
  }
  if (medicinesUnsubs.has(uid)) {
    return medicinesUnsubs.get(uid);
  }
  const colRef = fbStore.collection(db, "users", uid, "medicines");
  const unsub = fbStore.onSnapshot(
    colRef,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      medicinesCache.set(uid, list);
      if (onUpdate) onUpdate(list);
    },
    () => {
      // Ignore snapshot listener errors offline
    }
  );
  medicinesUnsubs.set(uid, unsub);
  return unsub;
}

export async function listMedicines(uid) {
  await initDb();
  if (useLocalFallback) {
    return [...getLocalStore(uid).medicines].sort((a, b) => a.name.localeCompare(b.name));
  }
  if (medicinesCache.has(uid)) {
    return [...medicinesCache.get(uid)];
  }
  subscribeMedicines(uid);
  const colRef = fbStore.collection(db, "users", uid, "medicines");
  let snap;
  try {
    snap = await Promise.race([
      fbStore.getDocs(colRef),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2500)),
    ]);
  } catch {
    try {
      snap = await fbStore.getDocsFromCache(colRef);
    } catch {
      return [];
    }
  }
  const list = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  medicinesCache.set(uid, list);
  return list;
}

export async function getMedicine(uid, medId) {
  await initDb();
  if (useLocalFallback) {
    return getLocalStore(uid).medicines.find((m) => m.id === medId) || null;
  }
  const docRef = fbStore.doc(db, "users", uid, "medicines", medId);
  try {
    const snap = await Promise.race([
      fbStore.getDoc(docRef),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2500)),
    ]);
    return snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch {
    try {
      const snap = await fbStore.getDocFromCache(docRef);
      return snap.exists() ? { id: snap.id, ...snap.data() } : null;
    } catch {
      return null;
    }
  }
}

function getCachedRefillSettings(uid) {
  try {
    const raw = localStorage.getItem(`${REFILL_SETTINGS_PREFIX}${uid}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        refillTime: parsed?.refillTime || "09:00",
        refillEnabled: parsed?.refillEnabled !== false,
      };
    }
  } catch {
    // Ignore parse errors
  }
  return { refillTime: "09:00", refillEnabled: true };
}

export async function getRefillSettings(uid) {
  await initDb();
  const cached = getCachedRefillSettings(uid);
  if (useLocalFallback) {
    return cached;
  }
  try {
    const snap = await Promise.race([
      fbStore.getDoc(fbStore.doc(db, "users", uid, "settings", "preferences")),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2500)),
    ]);
    if (snap.exists()) {
      const data = snap.data();
      const merged = {
        refillTime: data?.refillTime || cached.refillTime,
        refillEnabled: typeof data?.refillEnabled === "boolean" ? data.refillEnabled : cached.refillEnabled,
      };
      localStorage.setItem(`${REFILL_SETTINGS_PREFIX}${uid}`, JSON.stringify(merged));
      return merged;
    }
  } catch {
    // Fall back to cached offline settings
  }
  return cached;
}

export async function saveRefillSettings(uid, { refillTime, refillEnabled }) {
  await initDb();
  const payload = {
    refillTime: refillTime || "09:00",
    refillEnabled: Boolean(refillEnabled),
  };
  localStorage.setItem(`${REFILL_SETTINGS_PREFIX}${uid}`, JSON.stringify(payload));
  window.Native?.setRefillSettings?.(payload.refillTime, payload.refillEnabled);

  if (!useLocalFallback) {
    await Promise.race([
      fbStore.setDoc(fbStore.doc(db, "users", uid, "settings", "preferences"), payload, { merge: true }),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  }
  return payload;
}

export async function syncNativeReminders(uid) {
  if (!uid || typeof window.Native?.syncReminders !== "function") return;
  const medicines = await listMedicines(uid);
  const payload = [];
  for (const med of medicines) {
    if (!med.active) continue;
    const times = Array.isArray(med.times) && med.times.length ? med.times : ["09:00"];
    for (const time of times) {
      payload.push({
        medicineId: med.id,
        name: med.name,
        dosage: med.dosage || "",
        time,
        stockCount: Number(med.stockCount) || 0,
        refillThreshold: Number(med.refillThreshold) || 0,
      });
    }
  }
  window.Native.syncReminders(JSON.stringify(payload));
  const refill = getCachedRefillSettings(uid);
  window.Native?.setRefillSettings?.(refill.refillTime, refill.refillEnabled);
}

export async function saveMedicine(uid, med, medId = null) {
  await initDb();
  const payload = {
    name: med.name.trim(),
    dosage: med.dosage.trim(),
    times: Array.isArray(med.times) ? [...med.times].sort() : [],
    notes: (med.notes || "").trim(),
    stockCount: Number(med.stockCount) || 0,
    refillThreshold: Number(med.refillThreshold) || 0,
    active: Boolean(med.active),
  };

  let savedId = medId;
  if (useLocalFallback) {
    const store = getLocalStore(uid);
    if (medId) {
      const idx = store.medicines.findIndex((m) => m.id === medId);
      if (idx >= 0) {
        store.medicines[idx] = { id: medId, ...payload };
      } else {
        store.medicines.push({ id: medId, ...payload });
      }
      saveLocalStore(uid, store);
    } else {
      savedId = "med_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
      store.medicines.push({ id: savedId, ...payload });
      saveLocalStore(uid, store);
    }
  } else if (medId) {
    await Promise.race([
      fbStore.setDoc(fbStore.doc(db, "users", uid, "medicines", medId), payload, { merge: true }),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  } else {
    const ref = fbStore.doc(fbStore.collection(db, "users", uid, "medicines"));
    savedId = ref.id;
    await Promise.race([
      fbStore.setDoc(ref, payload),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  }

  medicinesCache.delete(uid);
  await syncNativeReminders(uid);
  return savedId;
}

export async function deleteMedicine(uid, medId) {
  await initDb();
  if (useLocalFallback) {
    const store = getLocalStore(uid);
    store.medicines = store.medicines.filter((m) => m.id !== medId);
    saveLocalStore(uid, store);
  } else {
    await fbStore.deleteDoc(fbStore.doc(db, "users", uid, "medicines", medId));
  }
  medicinesCache.delete(uid);
  await syncNativeReminders(uid);
}

export function subscribeDoseLogs(uid, onUpdate = null) {
  if (!uid || useLocalFallback || !db || !fbStore?.onSnapshot) {
    return () => {};
  }
  if (doseLogsUnsubs.has(uid)) {
    return doseLogsUnsubs.get(uid);
  }
  const colRef = fbStore.collection(db, "users", uid, "doseLogs");
  const unsub = fbStore.onSnapshot(
    colRef,
    (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      doseLogsCache.set(uid, list);
      if (onUpdate) onUpdate(list);
    },
    () => {
      // Ignore snapshot listener errors offline
    }
  );
  doseLogsUnsubs.set(uid, unsub);
  return unsub;
}

export async function listDoseLogs(uid, sinceIso = null) {
  await initDb();
  if (useLocalFallback) {
    const logs = getLocalStore(uid).doseLogs || [];
    return sinceIso ? logs.filter((l) => l.scheduledAt >= sinceIso) : logs;
  }
  if (doseLogsCache.has(uid)) {
    const cached = doseLogsCache.get(uid);
    return sinceIso ? cached.filter((l) => l.scheduledAt >= sinceIso) : [...cached];
  }
  subscribeDoseLogs(uid);
  const colRef = fbStore.collection(db, "users", uid, "doseLogs");
  const q = sinceIso
    ? fbStore.query(colRef, fbStore.where("scheduledAt", ">=", sinceIso))
    : colRef;
  try {
    const snap = await Promise.race([
      fbStore.getDocs(q),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 2500)),
    ]);
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (!sinceIso) doseLogsCache.set(uid, list);
    return list;
  } catch {
    try {
      const snap = await fbStore.getDocsFromCache(q);
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch {
      return [];
    }
  }
}

export async function logDose(uid, { medicineId, scheduledAt, status, loggedAt = null }) {
  await initDb();
  const entry = {
    medicineId,
    scheduledAt,
    status,
    loggedAt: loggedAt || new Date().toISOString(),
  };

  if (useLocalFallback) {
    const store = getLocalStore(uid);
    const existingIdx = store.doseLogs.findIndex(
      (l) => l.medicineId === medicineId && l.scheduledAt === scheduledAt
    );
    const prevStatus = existingIdx >= 0 ? store.doseLogs[existingIdx].status : null;
    if (existingIdx >= 0) {
      store.doseLogs[existingIdx] = { ...store.doseLogs[existingIdx], ...entry };
    } else {
      store.doseLogs.push({ id: "log_" + Date.now(), ...entry });
    }
    if (status === "taken" && prevStatus !== "taken") {
      const med = store.medicines.find((m) => m.id === medicineId);
      if (med && med.stockCount > 0) med.stockCount -= 1;
    }
    saveLocalStore(uid, store);
    await syncNativeReminders(uid);
    return;
  }

  // Deterministic doc ID per medicine + scheduled slot prevents duplicate logs
  const docId = `${medicineId}_${scheduledAt.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  // Optimistic in-memory update so Today UI refreshes immediately offline
  const cachedLogs = doseLogsCache.get(uid) || [];
  const existingIdx = cachedLogs.findIndex(
    (l) => l.id === docId || (l.medicineId === medicineId && l.scheduledAt === scheduledAt)
  );
  const prevStatus = existingIdx >= 0 ? cachedLogs[existingIdx].status : null;
  if (existingIdx >= 0) {
    cachedLogs[existingIdx] = { ...cachedLogs[existingIdx], id: docId, ...entry };
  } else {
    cachedLogs.push({ id: docId, ...entry });
  }
  doseLogsCache.set(uid, cachedLogs);

  const logRef = fbStore.doc(db, "users", uid, "doseLogs", docId);
  fbStore.setDoc(logRef, entry, { merge: true }).catch((err) => {
    console.warn("Firestore doseLog queued/failed:", err);
  });

  if (status === "taken" && prevStatus !== "taken") {
    const cachedMeds = medicinesCache.get(uid);
    const med = cachedMeds?.find((m) => m.id === medicineId);
    if (med && Number(med.stockCount) > 0) {
      const nextStock = Number(med.stockCount) - 1;
      med.stockCount = nextStock;
      const medRef = fbStore.doc(db, "users", uid, "medicines", medicineId);
      fbStore.updateDoc(medRef, { stockCount: nextStock }).catch((err) => {
        console.warn("Firestore stock update queued/failed:", err);
      });
    }
  }

  syncNativeReminders(uid).catch((err) => console.warn("syncNativeReminders warning:", err));
}

export async function seedDemoData(uid) {
  const samples = [
    {
      name: "Amlodipine (BP)",
      dosage: "5 mg — 1 tablet",
      times: ["08:00"],
      notes: "Take in the morning with water for blood pressure.",
      stockCount: 18,
      refillThreshold: 7,
      active: true,
    },
    {
      name: "Metformin (Diabetes)",
      dosage: "500 mg — 1 tablet",
      times: ["08:30", "20:00"],
      notes: "Take with breakfast and dinner.",
      stockCount: 12,
      refillThreshold: 10,
      active: true,
    },
    {
      name: "Vitamin D3",
      dosage: "1000 IU — 1 softgel",
      times: ["13:00"],
      notes: "Take after lunch.",
      stockCount: 4,
      refillThreshold: 5,
      active: true,
    },
  ];

  const existing = await listMedicines(uid);
  const existingNames = new Set(existing.map((m) => m.name.toLowerCase()));
  let added = 0;

  for (const med of samples) {
    if (!existingNames.has(med.name.toLowerCase())) {
      await saveMedicine(uid, med);
      added++;
    }
  }
  return added;
}
