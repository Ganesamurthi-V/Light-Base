// Creates the "Student Management" project in Lightbase and fills it with demo data.
//   node scripts/setup.mjs           first run
//   node scripts/setup.mjs --reset   delete that project and start again
// Uses the demo dashboard account below, or your own via LB_EMAIL and LB_PASSWORD.
import { readFile, writeFile } from 'node:fs/promises'
import { createClient } from '@lightbase/sdk'

const API = (process.env.LB_URL || 'http://localhost:3001').replace(/\/+$/, '')
const DEMO = { email: 'school-demo@example.com', password: 'school-demo-2026' }
const account = { email: process.env.LB_EMAIL || DEMO.email, password: process.env.LB_PASSWORD || DEMO.password }
const usingDemo = !process.env.LB_EMAIL && !process.env.LB_PASSWORD

const PROJECT_NAME = 'Student Management'
const LIVE_TABLES = ['classes', 'students', 'attendance', 'marks', 'announcements', 'materials']
const PASSWORD = 'school123'
const file = name => new URL(`../${name}`, import.meta.url)

// ─── Helpers ────────────────────────────────────────────────────────────────
async function request(method, path, { body, headers } = {}) {
  let res
  try {
    res = await fetch(API + path, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body && JSON.stringify(body),
    })
  } catch {
    throw new Error(`Cannot reach Lightbase at ${API}. Is it running? Set LB_URL if it is somewhere else.`)
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${data?.error ?? res.statusText}`), { status: res.status })
  return data
}

/** Unwraps the SDK's { data, error } */
async function must(query) {
  const { data, error } = await query
  if (error) throw new Error(error.message)
  return data
}

async function login() {
  try {
    return await request('POST', '/platform/auth/login', { body: account })
  } catch (err) {
    if (err.status !== 401) throw err
    if (!usingDemo) throw new Error(`Wrong Lightbase email or password for ${account.email}. Check LB_EMAIL and LB_PASSWORD.`)
  }
  try {
    return await request('POST', '/platform/auth/register', { body: account })
  } catch (err) {
    throw new Error(`Could not create the demo account (${err.message}). Set LB_EMAIL and LB_PASSWORD to your dashboard login.`)
  }
}

/** The last `count` weekdays before today, oldest first, as local YYYY-MM-DD */
function recentSchoolDays(count) {
  const days = []
  const d = new Date()
  while (days.length < count) {
    d.setDate(d.getDate() - 1)
    if (d.getDay() === 0 || d.getDay() === 6) continue
    days.unshift([d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'))
  }
  return days
}

// ─── 1. Project, tables, realtime and API key ───────────────────────────────
async function createProject() {
  const { token } = await login()
  const platform = (method, path, body) =>
    request(method, `/platform/projects${path}`, { body, headers: { authorization: `Bearer ${token}` } })

  const existing = (await platform('GET', '')).find(p => p.name === PROJECT_NAME)
  if (existing && !process.argv.includes('--reset')) {
    throw new Error(`"${PROJECT_NAME}" already exists in ${account.email}. ` +
      'To delete it with all its data and start again, run: node scripts/setup.mjs --reset')
  }
  if (existing) {
    await platform('DELETE', `/${existing.id}`)
    console.log('Deleted the old project')
  }

  const project = await platform('POST', '', { name: PROJECT_NAME })
  await platform('POST', `/${project.id}/sql`, { query: await readFile(file('lightbase/schema.sql'), 'utf8') })
  for (const table of LIVE_TABLES) {
    await platform('PATCH', `/${project.id}/tables/${table}`, { realtime_enabled: true })
  }
  await platform('PATCH', `/${project.id}`, { auth_settings: { site_url: 'http://localhost:5173' } })
  const { key } = await platform('POST', `/${project.id}/api-keys`, { name: 'Student web app', role: 'anon' })
  console.log('Created the project, tables, realtime and API key')
  return { id: project.id, serviceKey: project.service_role_key, publicKey: key }
}

// ─── 2. Logins, buckets and demo data ───────────────────────────────────────
async function seed({ id, serviceKey, publicKey }) {
  // The service key bypasses row level security. It stays in memory: never saved, never printed.
  const admin = createClient(API, serviceKey, { projectId: id, auth: { persistSession: false } })

  await must(admin.storage.createBucket('avatars', {
    public: true, fileSizeLimit: 2 * 1024 * 1024, allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
  }))
  await must(admin.storage.createBucket('materials', { fileSizeLimit: 20 * 1024 * 1024 }))

  const createUser = (email, app_metadata) => request('POST', `/v1/projects/${id}/auth/admin/users`, {
    headers: { apikey: serviceKey },
    body: { email, password: PASSWORD, email_confirm: true, app_metadata },
  })
  await createUser('teacher@school.test', { role: 'teacher' })
  const logins = {
    'asha@school.test': (await createUser('asha@school.test')).id,
    'rahul@school.test': (await createUser('rahul@school.test')).id,
  }

  const classes = await must(admin.from('classes').insert(
    ['Grade 10 A', 'Grade 10 B', 'Grade 11 Science'].map(name => ({ name }))))
  const classId = name => classes.find(c => c.name === name).id

  const students = await must(admin.from('students').insert([
    ['Asha Nair', 'Grade 10 A'],
    ['Rahul Verma', 'Grade 10 A'],
    ['Karthik Subramanian', 'Grade 10 A'],
    ['Fatima Sheikh', 'Grade 10 A'],
    ['Priya Deshmukh', 'Grade 10 B'],
    ['Arjun Singh Gill', 'Grade 10 B'],
    ['Meera Iyer', 'Grade 10 B', 'inactive'],
    ['Debjani Chatterjee', 'Grade 11 Science'],
    ['Joseph Kurian', 'Grade 11 Science'],
    ['Ananya Reddy', 'Grade 11 Science'],
  ].map(([full_name, className, status = 'active'], i) => {
    const email = `${full_name.split(' ')[0].toLowerCase()}@school.test`
    return {
      full_name, email, status,
      user_id: logins[email] ?? null,
      roll_no: `S${101 + i}`,
      class_id: classId(className),
      phone: `+91 90000 000${String(i + 1).padStart(2, '0')}`,
    }
  })))
  const active = students.filter(s => s.status === 'active')

  // Simple arithmetic instead of random numbers, so every setup gives the same data
  await must(admin.from('attendance').insert(recentSchoolDays(10).flatMap((date, d) =>
    active.map((s, i) => {
      const n = (i * 5 + d * 3) % 13
      return { student_id: s.id, date, status: n === 0 ? 'absent' : n === 1 ? 'late' : 'present' }
    }))))

  const subjects = ['Mathematics', 'Science', 'English', 'Social Studies']
  await must(admin.from('marks').insert(active.flatMap((s, i) =>
    ['Unit Test 1', 'Mid Term'].flatMap((exam, e) =>
      subjects.map((subject, j) => ({
        student_id: s.id, subject, exam, score: 55 + (i * 17 + j * 11 + e * 6) % 43, max_score: 100,
      }))))))

  await must(admin.from('announcements').insert([
    {
      title: 'Mid term results are out',
      body: 'Marks for all four subjects are on your Overview page. Speak to your class teacher if anything looks wrong.',
    },
    {
      title: 'Science fair sign-up',
      body: 'Teams of two or three. Give your project title to your science teacher by Friday.',
    },
  ].map(a => ({ ...a, author: 'teacher@school.test' }))))

  // Uploaded as the teacher, because only a file's uploader can replace or delete it later
  const teacher = createClient(API, publicKey, { projectId: id, auth: { persistSession: false } })
  await must(teacher.auth.signInWithPassword('teacher@school.test', PASSWORD))
  const notes = new Blob([
    'Quadratic equations: revision notes\n\n',
    'Standard form:  ax^2 + bx + c = 0, where a is not 0\n',
    'Formula:        x = (-b +/- sqrt(b^2 - 4ac)) / 2a\n',
    'Discriminant:   D = b^2 - 4ac\n',
    '  D > 0  two different real roots\n  D = 0  one repeated root\n  D < 0  no real roots\n\n',
    'Try these:\n  1. x^2 - 5x + 6 = 0\n  2. 2x^2 + 3x - 2 = 0\n  3. x^2 + 4x + 4 = 0\n',
  ], { type: 'text/plain' })
  const path = `${crypto.randomUUID()}/quadratic-equations.txt`
  await must(teacher.storage.from('materials').upload(path, notes))
  await must(teacher.from('materials').insert({
    title: 'Quadratic equations: revision notes', path, file_name: 'quadratic-equations.txt', size: notes.size,
  }))
  await teacher.auth.signOut()
  console.log(`Added ${classes.length} classes, ${students.length} students, attendance, marks, announcements and a study file`)
}

// ─── Run ────────────────────────────────────────────────────────────────────
try {
  const project = await createProject()
  await seed(project)
  await writeFile(file('.env.local'), [
    '# Written by scripts/setup.mjs. These values are public: they ship to the browser.',
    `VITE_LB_URL=${API}`,
    `VITE_LB_PROJECT_ID=${project.id}`,
    `VITE_LB_ANON_KEY=${project.publicKey}`,
    '',
  ].join('\n'))
  console.log(`
Wrote .env.local

Next:
  npm run verify   check that everything works
  npm run dev      open http://localhost:5173

App logins (password ${PASSWORD}):
  teacher@school.test   teacher
  asha@school.test      student
  rahul@school.test     student

Lightbase dashboard login: ${usingDemo ? `${DEMO.email} / ${DEMO.password}` : account.email}`)
} catch (err) {
  console.error(`\nSetup failed: ${err.message}`)
  process.exitCode = 1
}
