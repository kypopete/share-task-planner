// Security-rules tests. Run inside the Firestore emulator:
//   npx firebase emulators:exec --only firestore --project demo-planner "node --test tests/rules"
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, writeBatch, arrayUnion, deleteDoc, addDoc, collection, serverTimestamp, Timestamp } from 'firebase/firestore';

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
  b.set(doc(db, 'usernames/pete'), { uid: 'pete' });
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
  // two people: a third, even with the right code, can't join or read anything
  await assertFails(updateDoc(doc(as('eve'), 'spaces/s1'), { members: arrayUnion('eve'), 'memberNames.eve': 'eve', joinCode: 'ABC234' }));
  await assertFails(getDoc(doc(as('eve'), 'spaces/s1/lists/l1')));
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
});

test('usernames: claim first, never steal, never rename', async () => {
  await makeSpace();
  const sam = as('sam');
  // can't create a profile with a name you haven't claimed
  await assertFails(setDoc(doc(sam, 'users/sam'), { username: 'sam', spaceId: null }));
  // can't claim someone else's name, or claim it for someone else
  await assertFails(setDoc(doc(sam, 'usernames/pete'), { uid: 'sam' }));
  await assertFails(setDoc(doc(sam, 'usernames/samuel'), { uid: 'eve' }));
  await assertFails(setDoc(doc(sam, 'usernames/Bad Name'), { uid: 'sam' }));
  // claim + profile together
  const b = writeBatch(sam);
  b.set(doc(sam, 'usernames/sam'), { uid: 'sam' });
  b.set(doc(sam, 'users/sam'), { username: 'sam', spaceId: null });
  await assertSucceeds(b.commit());
  // can't switch to another (even unclaimed) name later
  await assertFails(updateDoc(doc(sam, 'users/sam'), { username: 'pete' }));
  await assertSucceeds(updateDoc(doc(sam, 'users/sam'), { spaceId: 's1' }));
  // a Google user can't grab a name that's already claimed
  await assertFails(setDoc(doc(as('g1'), 'usernames/sam'), { uid: 'g1' }));
});

test("activity: members append as themselves; history can't be edited; outsiders see nothing", async () => {
  await makeSpace();
  const pete = as('pete');
  const entry = { type: 'item_done', by: 'pete', at: serverTimestamp(), listId: 'l1', listName: 'Groceries', text: 'Milk' };
  const ref = await assertSucceeds(addDoc(collection(pete, 'spaces/s1/activity'), entry));
  await assertFails(addDoc(collection(pete, 'spaces/s1/activity'), { ...entry, by: 'sam' })); // can't pretend to be sam
  await assertFails(updateDoc(doc(pete, `spaces/s1/activity/${ref.id}`), { text: 'Eggs' }));
  await assertFails(getDoc(doc(as('eve'), `spaces/s1/activity/${ref.id}`)));
  await assertFails(deleteDoc(doc(as('eve'), `spaces/s1/activity/${ref.id}`)));
  // a member can delete it (that's how deleting a whole space clears its history)
  await assertSucceeds(deleteDoc(doc(pete, `spaces/s1/activity/${ref.id}`)));
  await assertFails(addDoc(collection(as('eve'), 'spaces/s1/activity'), { ...entry, by: 'eve' }));
});

test('reminders: members set and clear them; outsiders cannot', async () => {
  await makeSpace();
  const r = { listId: 'l1', listName: 'Groceries', text: 'Milk', at: Timestamp.fromMillis(Date.now() + 3600e3), by: 'pete' };
  await assertSucceeds(setDoc(doc(as('pete'), 'spaces/s1/reminders/i1'), r));
  await assertFails(setDoc(doc(as('pete'), 'spaces/s1/reminders/i2'), { ...r, at: 'tomorrow' }));
  await assertFails(getDoc(doc(as('eve'), 'spaces/s1/reminders/i1')));
  await assertFails(deleteDoc(doc(as('eve'), 'spaces/s1/reminders/i1')));
  await assertSucceeds(deleteDoc(doc(as('pete'), 'spaces/s1/reminders/i1')));
});

async function withSam() {
  await makeSpace();
  await assertSucceeds(updateDoc(doc(as('sam'), 'spaces/s1'), { members: arrayUnion('sam'), 'memberNames.sam': 'sam', joinCode: 'ABC234' }));
}

test('nudges: sent as yourself, only the read list changes, outsiders see nothing', async () => {
  await withSam();
  const n = { from: 'pete', fromUid: 'pete', listId: 'l1', listName: 'Groceries', left: 2, message: 'Grab milk?', at: serverTimestamp(), readBy: ['pete'], pushed: false };
  await assertSucceeds(setDoc(doc(as('pete'), 'spaces/s1/nudges/n1'), n));
  await assertFails(setDoc(doc(as('pete'), 'spaces/s1/nudges/n2'), { ...n, from: 'sam', fromUid: 'sam' }));
  await assertFails(setDoc(doc(as('pete'), 'spaces/s1/nudges/n3'), { ...n, pushed: true }));
  await assertFails(setDoc(doc(as('pete'), 'spaces/s1/nudges/n4'), { ...n, message: 'x'.repeat(301) }));
  await assertFails(setDoc(doc(as('pete'), 'spaces/s1/nudges/n6'), { ...n, at: Timestamp.fromMillis(Date.now() + 864e5) }));
  await assertFails(setDoc(doc(as('pete'), 'spaces/s1/nudges/n7'), { ...n, listName: 'x'.repeat(61) }));
  await assertFails(setDoc(doc(as('eve'), 'spaces/s1/nudges/n5'), { ...n, from: 'eve', fromUid: 'eve', readBy: ['eve'] }));
  await assertFails(getDoc(doc(as('eve'), 'spaces/s1/nudges/n1')));
  await assertSucceeds(getDoc(doc(as('sam'), 'spaces/s1/nudges/n1')));
  await assertSucceeds(updateDoc(doc(as('sam'), 'spaces/s1/nudges/n1'), { readBy: arrayUnion('sam') }));
  await assertFails(updateDoc(doc(as('sam'), 'spaces/s1/nudges/n1'), { message: 'edited' }));
  await assertFails(updateDoc(doc(as('sam'), 'spaces/s1/nudges/n1'), { pushed: true }));
  await assertFails(updateDoc(doc(as('sam'), 'spaces/s1/nudges/n1'), { readBy: [] }));
});

test('devices: register your own push token; nobody can read tokens', async () => {
  await withSam();
  await assertSucceeds(setDoc(doc(as('sam'), 'spaces/s1/devices/tok1'), { uid: 'sam', updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(as('sam'), 'spaces/s1/devices/tok2'), { uid: 'pete', updatedAt: serverTimestamp() }));
  await assertFails(getDoc(doc(as('pete'), 'spaces/s1/devices/tok1')));
  await assertFails(setDoc(doc(as('eve'), 'spaces/s1/devices/tok3'), { uid: 'eve', updatedAt: serverTimestamp() }));
});

test('items: priority must be high, normal or low', async () => {
  await makeSpace();
  const pete = as('pete');
  await assertSucceeds(updateDoc(doc(pete, 'spaces/s1/lists/l1/items/i1'), { priority: 'high' }));
  await assertSucceeds(updateDoc(doc(pete, 'spaces/s1/lists/l1/items/i1'), { priority: 'low' }));
  await assertFails(updateDoc(doc(pete, 'spaces/s1/lists/l1/items/i1'), { priority: 'urgent!!' }));
});

test('spaces: members restyle and delete them; outsiders can do neither', async () => {
  await makeSpace();
  await assertSucceeds(updateDoc(doc(as('pete'), 'spaces/s1'), { name: 'Home', icon: '🏠', color: 2 }));
  await assertFails(updateDoc(doc(as('pete'), 'spaces/s1'), { ownerId: 'eve' }));
  await assertFails(updateDoc(doc(as('pete'), 'spaces/s1'), { color: 'red' }));
  await assertFails(updateDoc(doc(as('eve'), 'spaces/s1'), { icon: '💀' }));
  await assertFails(deleteDoc(doc(as('eve'), 'spaces/s1/lists/l1')));
  await assertFails(deleteDoc(doc(as('eve'), 'spaces/s1')));
  await assertSucceeds(deleteDoc(doc(as('pete'), 'spaces/s1/lists/l1')));
  await assertSucceeds(deleteDoc(doc(as('pete'), 'spaces/s1')));
});

test('categories: a list of up to 20 on the list, a short id on the item', async () => {
  await makeSpace();
  const list = doc(as('pete'), 'spaces/s1/lists/l1'), item = doc(as('pete'), 'spaces/s1/lists/l1/items/i1');
  const cat = (i) => ({ id: `c${i}`, name: `Cat ${i}`, color: i });
  await assertSucceeds(updateDoc(list, { categoriesOn: true, categories: [cat(1), cat(2)] }));
  await assertSucceeds(updateDoc(item, { category: 'c1' }));
  await assertSucceeds(updateDoc(item, { category: '' }));
  await assertFails(updateDoc(list, { categories: 'Kitchen' }));
  await assertFails(updateDoc(list, { categoriesOn: 'yes' }));
  await assertFails(updateDoc(list, { categories: Array.from({ length: 21 }, (_, i) => cat(i)) }));
  await assertFails(updateDoc(item, { category: 'x'.repeat(41) }));
  await assertFails(updateDoc(doc(as('eve'), 'spaces/s1/lists/l1'), { categories: [cat(1)] }));
});
