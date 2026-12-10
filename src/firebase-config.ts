// Web app config from Firebase console → Project settings → Your apps → Web.
// These values identify the project; they are not secrets. Access is enforced by firestore.rules.
export const firebaseConfig = {
  apiKey: 'AIzaSyBx1H5XI0VSoSlwUq_KypNXtFHVoxDh7tc',
  authDomain: 'share-task-planner.firebaseapp.com',
  projectId: 'share-task-planner',
  storageBucket: 'share-task-planner.firebasestorage.app',
  messagingSenderId: '349508503810',
  appId: '1:349508503810:web:f25ce43d176f84cea61a1b',
};

export const firebaseConfigured = !firebaseConfig.apiKey.startsWith('REPLACE');
