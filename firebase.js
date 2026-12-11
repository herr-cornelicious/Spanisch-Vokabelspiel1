// =====================================================
// FIREBASE-VERBINDUNG
// Hier steht alles, was mit Login, Speichern und
// Rangliste zu tun hat.
// =====================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, serverTimestamp, where, getCountFromServer,
  collection, query, orderBy, limit, onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// -----------------------------------------------------
// HIER DEINE DATEN AUS DER FIREBASE-KONSOLE EINFÜGEN
// (Projekteinstellungen → Allgemein → Meine Apps → Web-App → Konfiguration)
// Diese Daten sind nicht geheim – sie dürfen öffentlich auf GitHub stehen.
// -----------------------------------------------------
const firebaseConfig = {
  apiKey: "AIzaSyA4KEnqXzmG44ubXXQqol8rx_Rxoh4K7jo",
  authDomain: "spanisch-vokabelspiele.firebaseapp.com",
  projectId: "spanisch-vokabelspiele",
  storageBucket: "spanisch-vokabelspiele.firebasestorage.app",
  messagingSenderId: "743068430421",
  appId: "1:743068430421:web:493b56de5b4e08585ea4dc"
};

const app  = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db   = getFirestore(app);

// Spielername wird intern zu einer "E-Mail" umgebaut,
// damit Schüler:innen keine echte E-Mail-Adresse brauchen.
const zuEmail = name => name.toLowerCase() + "@tragaperras.spiel";

const STARTGELD = 100;
let registrierungLaeuft = false;

window.FB = {
  async registrieren(name, passwort) {
    registrierungLaeuft = true;
    try {
      const konto = await createUserWithEmailAndPassword(auth, zuEmail(name), passwort);
      await setDoc(doc(db, "spieler", konto.user.uid), {
        name: name, geld: STARTGELD, gesamt: STARTGELD, zeit: serverTimestamp()
      });
    } finally { registrierungLaeuft = false; }
    window.loginGeaendert({ name, geld: STARTGELD, gesamt: STARTGELD, fehler: [] });
  },

  einloggen(name, passwort) {
    return signInWithEmailAndPassword(auth, zuEmail(name), passwort);
  },

  ausloggen() { return signOut(auth); },

  async ladeSpieler() {
    const nutzer = auth.currentUser;
    if (!nutzer) return null;
    const snap = await getDoc(doc(db, "spieler", nutzer.uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      name: d.name, geld: d.geld,
      gesamt: typeof d.gesamt === "number" ? d.gesamt : d.geld,
      fehler: d.fehler || [], inventar: d.inventar || {}, besitz: d.besitz || [], aktiv: d.aktiv || {},
      sticker: d.sticker || [], erfolge: d.erfolge || {}
    };
  },

  // Speichert Kontostand, Gesamtsumme, Fehlerwörter, Inventar, Käufe und Auswahl
  speichere(felder) {
    return updateDoc(doc(db, "spieler", auth.currentUser.uid), { ...felder, zeit: serverTimestamp() });
  },

  // Ruft "anzeigen" bei jeder Änderung der Top 10 auf.
  // Gibt eine Funktion zurück, mit der man das Beobachten stoppt.
  // Rangliste über eine normale Web-Anfrage (falls die Live-Verbindung blockiert ist)
  async rangliste() {
    const token = await auth.currentUser.getIdToken();
    const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents:runQuery`;
    const antwort = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
      body: JSON.stringify({ structuredQuery: {
        from: [{ collectionId: "spieler" }],
        orderBy: [{ field: { fieldPath: "gesamt" }, direction: "DESCENDING" }],
        limit: 10 } })
    });
    if (!antwort.ok) throw { code: "http-" + antwort.status, message: (await antwort.text()).slice(0, 200) };
    const zahl = v => v ? Number(v.integerValue ?? v.doubleValue ?? 0) : NaN;
    return (await antwort.json()).filter(x => x.document).map(x => {
      const d = x.document.fields || {};
      const aktiv = d.aktiv && d.aktiv.mapValue && d.aktiv.mapValue.fields;
      return {
        name: d.name && d.name.stringValue,
        gesamt: zahl(d.gesamt),
        abzeichen: (aktiv && aktiv.abzeichen && aktiv.abzeichen.stringValue) || "",
        ichSelbst: x.document.name.split("/").pop() === auth.currentUser.uid
      };
    });
  },

  beobachteRangliste(anzeigen, beiFehler) {
    const q = query(collection(db, "spieler"), orderBy("gesamt", "desc"), limit(10));
    return onSnapshot(q, snap => {
      anzeigen(snap.docs.map(d => ({
        name: d.data().name,
        gesamt: d.data().gesamt,
        abzeichen: (d.data().aktiv && d.data().aktiv.abzeichen) || "",
        ichSelbst: d.id === auth.currentUser?.uid
      })));
    }, fehler => { console.warn("Rangliste:", fehler); if (beiFehler) beiFehler(fehler); });
  },

  // Platz in der Rangliste: Anzahl der Spieler:innen mit mehr Gesamtgeld + 1
  async platz(gesamt) {
    const q = query(collection(db, "spieler"), where("gesamt", ">", gesamt));
    const snap = await getCountFromServer(q);
    return snap.data().count + 1;
  },

  fehlerText(e) {
    const texte = {
      "auth/email-already-in-use": "Dieser Spielername ist schon vergeben.",
      "auth/invalid-credential":   "Name oder Passwort falsch.",
      "auth/wrong-password":       "Name oder Passwort falsch.",
      "auth/user-not-found":       "Name oder Passwort falsch.",
      "auth/weak-password":        "Das Passwort braucht mindestens 6 Zeichen.",
      "auth/too-many-requests":    "Zu viele Versuche – warte kurz.",
      "auth/network-request-failed": "Keine Internetverbindung.",
      "auth/api-key-not-valid.-please-pass-a-valid-api-key.": "Firebase-Schlüssel ungültig (auth/api-key-not-valid).",
      "auth/operation-not-allowed": "In Firebase ist die Anmeldung per E-Mail/Passwort noch nicht aktiviert.",
      "auth/configuration-not-found": "In Firebase ist die Anmeldung per E-Mail/Passwort noch nicht aktiviert."
    };
    return texte[e.code] || ("Fehler: " + (e.code || e.message));
  }
};

// Login-Status beobachten (auch nach Neuladen der Seite)
onAuthStateChanged(auth, async nutzer => {
  if (!nutzer) { window.loginGeaendert(null); return; }
  if (registrierungLaeuft) return;          // registrieren() meldet sich selbst
  let daten = await window.FB.ladeSpieler();
  if (!daten) {
    // Konto ohne Spielstand (z. B. Registrierung abgebrochen) → neu anlegen
    const name = nutzer.email.split("@")[0];
    await setDoc(doc(db, "spieler", nutzer.uid), { name, geld: STARTGELD, gesamt: STARTGELD, zeit: serverTimestamp() });
    daten = { name, geld: STARTGELD, gesamt: STARTGELD, fehler: [] };
  }
  window.loginGeaendert(daten);
});
