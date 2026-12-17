# Student management on Lightbase

A small school app with teacher and student logins. There is no backend code: the React app talks straight to Lightbase through `@lightbase/sdk`, and Postgres row level security decides who can see and change what.

## Run it

Lightbase must be running first (`docker compose up -d` in the repository root).

```bash
cd project
npm install
npm run setup     # creates the Lightbase project, tables, API key, buckets and sample data
npm run dev       # http://localhost:5173
```

`npm run setup` writes `.env.local` for you. Run `npm run setup -- --reset` to delete the demo project and start fresh.

| Login | Email | Password |
|---|---|---|
| Teacher | `teacher@school.test` | `school123` |
| Student | `asha@school.test` | `school123` |
| Student | `rahul@school.test` | `school123` |
| Lightbase dashboard (http://localhost:3000) | your own dashboard account | your own password |

`npm run setup` uses a demo dashboard account by default. To create the project under your own dashboard account, set `LB_EMAIL` and `LB_PASSWORD` before running it (including with `--reset`).

These passwords are public sample values. Change them before putting this anywhere other people can reach.

## Five-minute demo

Open two windows side by side: the teacher in a normal window, a student in a private one.

1. **Authentication.** In the private window choose *Create an account*, then pick a class and send it for approval. The student now sees a waiting screen.
2. **Realtime.** The application appears in the teacher's window without a refresh. Approve it, and the student's screen opens by itself.
3. **Tables.** As the teacher, open *Attendance* and mark the student present. The student's overview updates immediately.
4. **Storage.** Upload a file under *Materials*. The student downloads it through a link that expires after 60 seconds. Profile photos use a public bucket.
5. **API keys and RLS.** In the Lightbase dashboard, open the project to see the tables, policies, users, files, request logs and the `Student web app` key.

## Where each Lightbase feature is used

| Feature | Code |
|---|---|
| Client and API key | `src/lib/lightbase.ts`, values from `.env.local` |
| Tables, RLS policies, SQL functions | `lightbase/schema.sql` |
| Sign up, sign in, sessions | `src/pages/SignIn.tsx`, `src/lib/auth.tsx` |
| Realtime | `src/lib/live.ts` |
| Private files with signed URLs | `src/pages/teacher/Materials.tsx`, `src/pages/student/Materials.tsx` |
| Public photos | `uploadAvatar` in `src/lib/lightbase.ts` |
| Calling a SQL function | `update_my_profile` in `src/pages/student/Profile.tsx` |
| Service key (server side only) | `scripts/setup.mjs` |

## How access works

- The browser holds one key, with the `anon` role. On its own it can read nothing from the tables.
- Signing in adds the user's token to every request. The policies in `schema.sql` then allow teachers to manage everything and students to read their own rows.
- A teacher is a user with `app_metadata.role = "teacher"`. Only the service key can set that, so nobody can promote themselves.
- The service key skips every rule. Only `npm run setup` uses it, and it is never saved.

**Storage is coarser than tables.** In Lightbase, any signed-in user can read any file in the project, including files in private buckets. That suits shared course materials. Do not use it for private documents such as ID proofs.

## Check it

```bash
npm run verify    # runs every rule above against the live API, using only the public key
npm run build     # type check and production build
```

Each `verify` run leaves one test login behind, because deleting logins needs the service key.

## Known limits

- A student a teacher adds by hand has no login. If that person later signs up with the same email, the app asks them to see a teacher. Linking the two by email would be unsafe, because this demo does not verify email addresses.
- Replacing a photo leaves the old file in the `avatars` bucket.
- `--reset` creates a new project and key, so everyone has to sign in again.
