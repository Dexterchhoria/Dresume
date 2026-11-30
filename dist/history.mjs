const database = 'dynamic-resume';
const store = 'applications';
let connection;

function openHistory() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open(database, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(store, { autoIncrement: true });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); connection = undefined; };
        resolve(db);
      };
    }).catch(error => {
      connection = undefined;
      throw error;
    });
  }
  return connection;
}

export async function saveApplication(result) {
  const db = await openHistory();
  const { jd, latex, coverLetter, ai, matched, gaps, exactBefore, exactAfter, coverage } = result;
  const record = { jd, latex, coverLetter, ai, matched, gaps, exactBefore, exactAfter, coverage, savedAt: Date.now() };
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.objectStore(store).add(record);
  });
}

export async function listApplications() {
  const db = await openHistory();
  return new Promise((resolve, reject) => {
    const request = db.transaction(store, 'readonly').objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result.reverse());
    request.onerror = () => reject(request.error);
  });
}
