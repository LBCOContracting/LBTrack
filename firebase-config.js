// Firebase project settings for LBTrack. These are public identifiers, not passwords -
// access is controlled by sign-in and the Firestore security rules (firestore.rules).
export const firebaseConfig = {
  apiKey: "AIzaSyBzbzfuylFs7a-Y-_u-SCkmx-nyussgke4",
  authDomain: "lbtrack-919af.firebaseapp.com",
  projectId: "lbtrack-919af",
  storageBucket: "lbtrack-919af.firebasestorage.app",
  messagingSenderId: "748799690081",
  appId: "1:748799690081:web:757e6089eba7c3035fb120",
};

// Only these email addresses can create an account.
export const ALLOWED_DOMAIN = "lbcocontracting.com";

// People who can edit the dropdown lists (Admin screen). Must match firestore.rules.
export const ADMINS = ["delladan@lbcocontracting.com"];
