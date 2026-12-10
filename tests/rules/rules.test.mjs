// Security-rules tests. Run inside the Firestore emulator:
//   npx firebase emulators:exec --only firestore --project demo-planner "node --test tests/rules"
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, writeBatch, arrayUnion, deleteDoc } from 'firebase/firestore';

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-planner',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
after(() => env.cleanup());
beforeEach(() => env.clearFirestore());

const as = (uid) => env.authenticatedContext(uid).firestore();

async function makeSpace() {
  const db = as('pete');
  const b = writeBatch(db);
  b.set(doc(db, 'spaces/s1'), { name: 'Home', ownerId: 'pete', members: ['pete'], memberNames: { pete: 'pete' }, inviteCode: 'ABC234' });
  b.set(doc(db, 'invites/ABC234'), { spaceId: 's1' });
  b.set(doc(db, 'users/pete'), { username: 'pete', spaceId: 's1' });
  await assertSucceeds(b.commit());
  await assertSucceeds(setDoc(doc(db, 'spaces/s1/lists/l1'), { name: 'Groceries', total: 0, doneCount: 0 }));
  await assertSucceeds(setDoc(doc(db, 'spaces/s1/lists/l1/items/i1'), { text: 'Milk', done: false }));
}

test('owner can create a space and use it', makeSpace);

test('outsiders cannot read or write a space', async () => {
  await makeSpace();
  const eve = as('eve');
  await assertFails(getDoc(doc(eve, 'spaces/s1')));
  await assertFails(getDoc(doc(eve, 'spaces/s1/lists/l1')));
  await assertFails(setDoc(doc(eve, 'spaces/s1/lists/l2'), { name: 'Hack' }));
  await assertFails(deleteDoc(doc(eve, 'spaces/s1/lists/l1/items/i1')));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'invites/ABC234')));
});

test('joining needs the right invite code and only adds yourself', async () => {
  await makeSpace();
  const sam = as('sam');
  await assertFails(updateDoc(doc(sam, 'spaces/s1'), { members: arrayUnion('sam'), 'memberNames.sam': 'sam', joinCode: 'WRONG1' }));
  await assertFails(updateDoc(doc(sam, 'spaces/s1'), { members: arrayUnion('sam', 'eve'), 'memberNames.sam': 'sam', joinCode: 'ABC234' }));
  await assertFails(updateDoc(doc(sam, 'spaces/s1'), { members: ['sam'], 'memberNames.sam': 'sam', joinCode: 'ABC234' }));
  await assertSucceeds(updateDoc(doc(sam, 'spaces/s1'), { members: arrayUnion('sam'), 'memberNames.sam': 'sam', joinCode: 'ABC234' }));
  await assertSucceeds(getDoc(doc(sam, 'spaces/s1/lists/l1')));
  await assertSucceeds(updateDoc(doc(sam, 'spaces/s1/lists/l1/items/i1'), { text: 'Milk', done: true }));
});

test('members cannot hijack ownership or the invite code', async () => {
  await makeSpace();
  const pete = as('pete');
  await assertFails(updateDoc(doc(pete, 'spaces/s1'), { ownerId: 'eve' }));
  await assertFails(updateDoc(doc(pete, 'spaces/s1'), { members: ['pete', 'eve'] }));
  await assertSucceeds(updateDoc(doc(pete, 'spaces/s1'), { name: 'Our house' }));
});

test('profiles are private', async () => {
  await makeSpace();
  await assertFails(getDoc(doc(as('sam'), 'users/pete')));
  await assertFails(setDoc(doc(as('sam'), 'users/pete'), { username: 'x', spaceId: null }));
  await assertSucceeds(setDoc(doc(as('sam'), 'users/sam'), { username: 'sam', spaceId: null }));
});
