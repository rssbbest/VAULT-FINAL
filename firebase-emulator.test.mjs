import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, doc, collection, setDoc, getDocFromServer, getDocsFromServer, deleteDoc, terminate } from 'firebase/firestore';

const projectId='demo-vault';
assert.match(process.env.FIRESTORE_EMULATOR_HOST || '',/^(127\.0\.0\.1|localhost):8080$/);
assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST || '',/^(127\.0\.0\.1|localhost):9099$/);
const clients=[];
async function client(name, signedIn=true) {
  const app=initializeApp({projectId,apiKey:'demo-key',authDomain:'demo-vault.firebaseapp.com'},name);
  const auth=getAuth(app);
  connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});
  const db=getFirestore(app);
  connectFirestoreEmulator(db,'127.0.0.1',8080);
  clients.push({app,db});
  const uid=signedIn ? (await createUserWithEmailAndPassword(auth,name+'@example.test',randomUUID())).user.uid : null;
  return {db,uid};
}
const denied = fn => assert.rejects(fn,e=>e.code==='permission-denied');
const path=(db,uid,symbol)=>doc(db,'users',uid,'watchlist',symbol);
const data=(uid,symbol)=>({symbol,userId:uid,addedAt:new Date().toISOString()});
try {
  const alice=await client('alice'), bob=await client('bob'), guest=await client('guest',false);
  await setDoc(path(alice.db,alice.uid,'M&M'),data(alice.uid,'M&M'));
  assert.equal((await getDocFromServer(path(alice.db,alice.uid,'M&M'))).data().symbol,'M&M');
  await denied(()=>getDocFromServer(path(bob.db,alice.uid,'M&M')));
  await denied(()=>getDocsFromServer(collection(bob.db,'users',alice.uid,'watchlist')));
  await denied(()=>getDocFromServer(path(guest.db,alice.uid,'M&M')));
  await denied(()=>setDoc(path(bob.db,alice.uid,'INFY'),data(alice.uid,'INFY')));
  await denied(()=>deleteDoc(path(bob.db,alice.uid,'M&M')));
  await denied(()=>setDoc(path(alice.db,alice.uid,'TCS'),data(bob.uid,'TCS')));
  await denied(()=>setDoc(path(alice.db,alice.uid,'TCS'),data(alice.uid,'INFY')));
  await denied(()=>setDoc(path(alice.db,alice.uid,'invalid stock'),data(alice.uid,'invalid stock')));
  await denied(()=>setDoc(path(alice.db,alice.uid,'TCS'),{...data(alice.uid,'TCS'),extra:true}));
  const symbols=Array.from({length:45},(_,i)=>'TEST'+i);
  await Promise.all(symbols.map(symbol=>setDoc(path(alice.db,alice.uid,symbol),data(alice.uid,symbol))));
  assert.equal((await getDocsFromServer(collection(alice.db,'users',alice.uid,'watchlist'))).size,46);
  await setDoc(path(bob.db,bob.uid,'TCS'),data(bob.uid,'TCS'));
  assert.equal((await getDocsFromServer(collection(bob.db,'users',bob.uid,'watchlist'))).size,1);
  await deleteDoc(path(alice.db,alice.uid,'M&M'));
  assert.equal((await getDocFromServer(path(alice.db,alice.uid,'M&M'))).exists(),false);
  console.log('Firebase emulator: owner CRUD, 45 concurrent additions, guest and cross-account denial passed');
} finally {
  await Promise.allSettled(clients.map(async ({app,db})=>{await terminate(db);await deleteApp(app)}));
}
