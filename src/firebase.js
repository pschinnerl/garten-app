import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator } from 'firebase/firestore';

// Die Web-Konfiguration enthält keine Geheimnisse; geschützt sind die Daten durch die Firestore-Regeln.
const firebaseConfig = {
  apiKey: 'AIzaSyAfP_2nF51cVGcuce18zRM3X6ErRnDMFBM',
  authDomain: 'garten-app-78506.firebaseapp.com',
  projectId: 'garten-app-78506',
  storageBucket: 'garten-app-78506.firebasestorage.app',
  messagingSenderId: '374164435101',
  appId: '1:374164435101:web:9f76275e06c4dc7d9ae474'
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
// Offline-Cache: Die App funktioniert auch ohne Netz im Garten und gleicht später ab.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});

// Nur für lokale Tests mit dem Firebase-Emulator (npm run dev mit VITE_EMULATOR=1); im veröffentlichten Build nicht aktiv.
if (import.meta.env.VITE_EMULATOR) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}
