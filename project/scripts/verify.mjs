// End-to-end check of the app's backend, using only the public key the browser gets.
//   npm run verify
// It removes every row and file it creates. One thing stays: the auth user from the
// signup check, because deleting auth users needs the service key.
import assert from 'node:assert/strict'
import { createClient } from '@lightbase/sdk'

const { VITE_LB_URL: url, VITE_LB_ANON_KEY: key, VITE_LB_PROJECT_ID: projectId } = process.env
const PASSWORD = 'school123'
const STUDENT_SELECT = '*, class:classes(id,name)'
const run = Date.now()

// ─── Helpers ────────────────────────────────────────────────────────────────
const clients = []
const cleanups = []

function client() {
  const c = createClient(url, key, { projectId, auth: { persistSession: false } })
  clients.push(c)
  return c
}

async function signIn(email) {
  const c = client()
  await must(c.auth.signInWithPassword(email, PASSWORD))
  return c
}

async function must(query) {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data
}

/** The request must be refused by the database's access rules */
async function denied(query) {
  const { error } = await query
  assert.equal(error?.status, 403, `expected 403, got ${error ? `${error.status} ${error.message}` : 'success'}`)
}

/** With RLS, updating a row you may not change succeeds but touches nothing */
async function changesNothing(query) {
  const { data, error } = await query
  if (error) assert.equal(error.status, 403, error.message)
  else assert.deepEqual(data, [])
}

async function check(name, fn) {
  try {
    await fn()
    console.log(`ok    ${name}`)
  } catch (err) {
    console.log(`FAIL  ${name}`)
    throw err
  }
}

function withTimeout(promise, what) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out waiting for ${what}`)), 10_000)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** Subscribes to a table, then returns a function that waits for a matching change */
async function watch(c, table, event) {
  const seen = []
  let notify = () => {}
  await withTimeout(new Promise((resolve, reject) => {
    c.channel(`verify-${table}`)
      .on('postgres_changes', { event, table }, change => { seen.push(change); notify() })
      .subscribe((status, err) => (status === 'SUBSCRIBED' ? resolve() : reject(err ?? new Error(status))))
  }), `the ${table} subscription`)
  return match => withTimeout(new Promise(resolve => {
    notify = () => { const hit = seen.find(match); if (hit) resolve(hit) }
    notify()
  }), `${event} on ${table}`)
}

// ─── Checks ─────────────────────────────────────────────────────────────────
async function main() {
  const anon = client()
  let teacher, asha, me, allStudents, temp

  await check('anonymous visitors read nothing', async () => {
    for (const table of ['classes', 'students', 'attendance', 'marks', 'announcements', 'materials']) {
      const { data, error } = await anon.from(table).select()
      if (error) assert.ok([401, 403].includes(error.status), error.message)
      else assert.deepEqual(data, [], table)
    }
  })

  await check('teacher signs in and lists students with their class', async () => {
    teacher = await signIn('teacher@school.test')
    allStudents = await must(teacher.from('students').select(STUDENT_SELECT).order('full_name'))
    assert.ok(allStudents.length >= 10)
    assert.equal(allStudents.find(s => s.email === 'asha@school.test').class.name, 'Grade 10 A')
  })

  await check('teacher marks attendance, and marking again updates the same row', async () => {
    ;[temp] = await must(teacher.from('students').insert({
      full_name: 'Verify Temp', email: `verify-temp-${run}@example.com`, status: 'active',
    }))
    cleanups.push(() => must(teacher.from('students').delete().eq('id', temp.id)))
    const mark = status => must(teacher.from('attendance')
      .upsert([{ student_id: temp.id, date: '2026-01-05', status }], { onConflict: 'student_id,date' }))
    await mark('absent')
    await mark('late')
    const rows = await must(teacher.from('attendance').select('date,status').eq('student_id', temp.id))
    assert.deepEqual(rows, [{ date: '2026-01-05', status: 'late' }])
  })

  await check('teacher deletes a student, and their attendance goes too', async () => {
    const deleted = await must(teacher.from('students').delete().eq('id', temp.id))
    assert.equal(deleted.length, 1)
    assert.deepEqual(await must(teacher.from('students').select().eq('id', temp.id)), [])
    assert.deepEqual(await must(teacher.from('attendance').select().eq('student_id', temp.id)), [])
  })

  await check('Asha sees only her own profile, attendance and marks', async () => {
    asha = await signIn('asha@school.test')
    const rows = await must(asha.from('students').select(STUDENT_SELECT))
    assert.deepEqual(rows.map(s => s.email), ['asha@school.test'])
    me = rows[0]
    for (const table of ['attendance', 'marks']) {
      const own = await must(asha.from(table).select())
      assert.ok(own.length > 0, `${table} is empty`)
      assert.ok(own.every(r => r.student_id === me.id), `${table} shows other students`)
    }
    const [mark] = await must(asha.from('marks').select('score').limit(1))
    assert.equal(typeof mark.score, 'number')
  })

  await check('Asha cannot add marks or edit or delete her student record', async () => {
    await denied(asha.from('marks').insert({ student_id: me.id, subject: 'Verify', exam: 'Verify', score: 100 }))
    await changesNothing(asha.from('marks').update({ score: 100 }).eq('student_id', me.id))
    await changesNothing(asha.from('students').update({ status: 'inactive', roll_no: 'S999' }).eq('id', me.id))
    await changesNothing(asha.from('students').delete().eq('id', me.id))
    assert.deepEqual(await must(asha.from('students').select(STUDENT_SELECT).single()), me)
  })

  await check('Asha uploads a photo and changes only her phone and photo', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const path = `verify-${run}/photo.png`
    const avatars = asha.storage.from('avatars')
    await must(avatars.upload(path, new Blob([png], { type: 'image/png' })))
    cleanups.push(() => must(avatars.remove([path])))
    const res = await fetch(avatars.getPublicUrl(path).data.publicUrl)
    assert.equal(res.status, 200)
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), png)

    cleanups.push(() => must(asha.rpc('update_my_profile', { new_phone: me.phone, new_avatar_path: me.avatar_path })))
    await must(asha.rpc('update_my_profile', { new_phone: '+91 90000 99999', new_avatar_path: path }))
    const after = await must(teacher.from('students').select(STUDENT_SELECT).order('full_name'))
    const expected = allStudents.map(s => (s.id === me.id ? { ...s, phone: '+91 90000 99999', avatar_path: path } : s))
    assert.deepEqual(after, expected)
  })

  await check('teacher uploads study material, Asha opens it by signed URL, anonymous cannot', async () => {
    const path = `verify-${run}/notes.txt`
    const files = teacher.storage.from('materials')
    await must(files.upload(path, new Blob(['verify notes'], { type: 'text/plain' })))
    cleanups.push(() => must(files.remove([path])))
    const [row] = await must(teacher.from('materials').insert({ title: 'Verify notes', path, file_name: 'notes.txt', size: 12 }))
    cleanups.push(() => must(teacher.from('materials').delete().eq('id', row.id)))

    const found = await must(asha.from('materials').select().eq('id', row.id).single())
    const { signedUrl } = await must(asha.storage.from('materials').createSignedUrl(found.path, 60))
    assert.equal(await (await fetch(signedUrl)).text(), 'verify notes')

    const anonFiles = anon.storage.from('materials')
    assert.ok((await anonFiles.download(path)).error, 'anonymous download worked')
    assert.ok((await anonFiles.createSignedUrl(path, 60)).error, 'anonymous signed URL worked')
    assert.equal((await fetch(anonFiles.getPublicUrl(path).data.publicUrl)).status, 404)
  })

  // ─── A new student joins ──────────────────────────────────────────────────
  const email = `verify-${run}@example.com`
  const newcomer = client()
  let application, teacherSees, newcomerSees

  await check('a new signup can apply, but only as pending', async () => {
    const { user } = await must(newcomer.auth.signUp({ email, password: PASSWORD }))
    const form = { user_id: user.id, full_name: 'Verify Newcomer', email }
    await denied(newcomer.from('students').insert({ ...form, status: 'active' }))

    teacherSees = await watch(teacher, 'students', 'INSERT')
    cleanups.push(() => must(teacher.from('students').delete().eq('email', email)))
    ;[application] = await must(newcomer.from('students').insert(form))
    assert.equal(application.status, 'pending')
  })

  await check('the teacher gets the application over realtime', async () => {
    const change = await teacherSees(c => c.new.id === application.id)
    assert.equal(change.new.full_name, 'Verify Newcomer')
  })

  await check('a pending student sees no announcements and cannot approve themselves', async () => {
    assert.deepEqual(await must(newcomer.from('announcements').select()), [])
    await changesNothing(newcomer.from('students').update({ status: 'active' }).eq('id', application.id))
    const mine = await must(newcomer.from('students').select().single())
    assert.equal(mine.status, 'pending')
  })

  await check('the teacher approves, and the student gets the change over realtime', async () => {
    newcomerSees = await watch(newcomer, 'students', 'UPDATE')
    const updated = await must(teacher.from('students').update({ status: 'active' }).eq('id', application.id))
    assert.equal(updated.length, 1)
    const change = await newcomerSees(c => c.new.id === application.id)
    assert.equal(change.new.status, 'active')
    assert.ok((await must(newcomer.from('announcements').select())).length >= 2)
  })

  await check('a student cannot make themselves a teacher', async () => {
    await must(newcomer.auth.updateUser({ data: { role: 'teacher' }, app_metadata: { role: 'teacher' } }))
    await must(newcomer.auth.refreshSession()) // a new token, with the new metadata in it
    assert.equal(await must(newcomer.rpc('is_teacher')), false)
    assert.equal((await must(newcomer.from('students').select())).length, 1)
    await denied(newcomer.from('announcements').insert({ title: 'Verify', body: 'No school tomorrow' }))
  })
}

// ─── Run ────────────────────────────────────────────────────────────────────
try {
  await main()
} catch (err) {
  console.error(err)
  process.exitCode = 1
}
for (const undo of cleanups.reverse()) {
  await undo().catch(err => {
    console.error(`Cleanup failed: ${err.message}`)
    process.exitCode = 1
  })
}
for (const c of clients) {
  c.realtime.removeAllChannels() // also closes the socket
  c.auth.dispose()
}
console.log(process.exitCode ? '\nSome checks failed' : '\nEverything works')
