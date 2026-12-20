import { initializeApp } from 'firebase/app';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
} from 'firebase/firestore';
import { getAuth, GoogleAuthProvider, connectAuthEmulator } from 'firebase/auth';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';
import { getMessaging, isSupported } from 'firebase/messaging';

// Your live Firebase configuration (Connected to me-central2)
const firebaseConfig = {
  apiKey: "AIzaSyC7jSWh02umV06YJif-INiwvwXMriEw55U",
  authDomain: "al-tawoos-erp.firebaseapp.com",
  projectId: "al-tawoos-erp",
  storageBucket: "al-tawoos-erp.firebasestorage.app",
  messagingSenderId: "590660260784",
  appId: "1:590660260784:web:157103d90b04c9940bfc75"
};

// Initialize Firebase SDK
export const app = initializeApp(firebaseConfig);

// Initialize Firestore Database with persistent local multi-tab IndexedDB cache
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager()
  })
});

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const functions = getFunctions(app, 'me-central1');

// Optional Firebase Local Emulator Suite hook (zero-cost local dev & rules/functions testing)
const useEmulatorsFlag =
  typeof import.meta !== 'undefined' && import.meta?.env?.VITE_USE_EMULATORS === 'true';

if (useEmulatorsFlag && typeof window !== 'undefined' && !window.__TAWOOS_EMULATORS_CONNECTED__) {
  try {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    connectFunctionsEmulator(functions, '127.0.0.1', 5001);
    window.__TAWOOS_EMULATORS_CONNECTED__ = true;
    console.info('[Firebase] Connected to Local Emulator Suite (Auth:9099, Firestore:8080, Functions:5001)');
  } catch (emuErr) {
    console.warn('[Firebase] Emulator connection warning:', emuErr?.message);
  }
}

let messagingInstance = null;
export async function getFirebaseMessaging() {
  if (typeof window === 'undefined') return null;
  try {
    const supported = await isSupported();
    if (!supported) return null;
    if (!messagingInstance) {
      messagingInstance = getMessaging(app);
    }
    return messagingInstance;
  } catch (e) {
    console.debug('Firebase Messaging isSupported error:', e);
    return null;
  }
}

/**
 * Helper: Converts any local PDF or image to a Base64 data attachment
 * to store directly in Firestore without needing a paid Cloud Storage bucket.
 * * @param {File} file - Native File object from <input type="file" />
 * @returns {Promise<{ name: string, size: string, type: string, url: string, uploadedAt: string }>}
 */
function compressImageToJpegDataUrl(file, maxWidth = 1400, maxHeight = 1400, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > height) {
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }
        } else if (height > maxHeight) {
          width = Math.round((width * maxHeight) / height);
          height = maxHeight;
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = (err) => reject(err);
      img.src = event.target.result;
    };
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

function isCompressibleImageFile(file) {
  if (!file) return false;
  const mime = String(file.type || '').toLowerCase();
  if (mime.startsWith('image/') && !mime.includes('svg') && !mime.includes('gif')) return true;
  return /\.(jpe?g|png|webp|heic|heif)$/i.test(String(file.name || ''));
}

export async function fileToDataUrl(file) {
  if (!file) return null;

  // Silently compress camera & gallery images so 2–8 MB mobile photos fit Firestore's 1 MB limit
  if (isCompressibleImageFile(file)) {
    try {
      let compressedUrl = await compressImageToJpegDataUrl(file, 1400, 1400, 0.72);
      if (compressedUrl && compressedUrl.length > 780 * 1024) {
        compressedUrl = await compressImageToJpegDataUrl(file, 1100, 1100, 0.58);
      }
      if (compressedUrl && compressedUrl.length <= 800 * 1024 * 1.38) {
        const approxBytes = Math.round((compressedUrl.length * 3) / 4);
        return {
          name: file.name,
          size: (approxBytes / 1024).toFixed(1) + ' KB',
          type: 'image/jpeg',
          url: compressedUrl,
          uploadedAt: new Date().toISOString(),
        };
      }
    } catch (compErr) {
      console.warn('Silent image compression failed; falling back to raw read:', compErr);
    }
  }

  // Safety limit: Firestore single document limit is 1MB
  if (file.size > 800 * 1024) {
    throw new Error(
      'حجم الملف يتجاوز الحد المسموح (800 كيلوبايت) للتخزين السحابي المباشر. يرجى اختيار ملف أصغر أو ضغط الملف.'
    );
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve({
        name: file.name,
        size: (file.size / 1024).toFixed(1) + ' KB',
        type: file.type,
        url: reader.result, // Native Base64 URL (opens PDFs & images in browser tabs)
        uploadedAt: new Date().toISOString(),
      });
    };
    reader.onerror = (err) => reject(err);
    reader.readAsDataURL(file);
  });
}

/**
 * Universal Document Viewer Helper
 * Converts Base64 Data URL to a native Blob URL to bypass browser top-frame navigation restrictions
 * @param {object|string} fileObj - The file object containing .url and .name
 */
export function openBase64Document(fileObj) {
  if (!fileObj) return;
  const dataUrl = typeof fileObj === 'object' ? fileObj.url : fileObj;
  if (!dataUrl) return;

  // If it's already an HTTPS link
  if (dataUrl.startsWith('http://') || dataUrl.startsWith('https://')) {
    window.open(dataUrl, '_blank', 'noopener,noreferrer');
    return;
  }

  // If it's a Base64 data URL
  try {
    const parts = dataUrl.split(',');
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'application/pdf';
    const bstr = atob(parts[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);

    while (n--) {
      u8arr[n] = bstr.charCodeAt(n);
    }

    const blob = new Blob([u8arr], { type: mime });
    const blobUrl = URL.createObjectURL(blob);
    window.open(blobUrl, '_blank');
  } catch (error) {
    console.error('Error opening Base64 document:', error);
    // Fallback: trigger download
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = (typeof fileObj === 'object' && fileObj.name) ? fileObj.name : 'document';
    link.click();
  }
}