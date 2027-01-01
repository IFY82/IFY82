# Fit to Be Me app: how to switch it on

Until you do this, the app opens as a demo with made-up clients. You need two accounts: Supabase (keeps the logins and records) and Netlify (puts the app online).

## 1. Create the database
1. Go to supabase.com, sign up and make a new project. Save the database password somewhere safe.
2. Open Authentication, then Users, then Add user. Enter your own email and a strong password, and tick Auto Confirm. This is your coach login.
3. Open SQL Editor. Paste in everything from `setup.sql`. Near the top, change `you@example.com` to the email you just used. Press Run.

## 2. Connect the app
1. In Supabase, open Project Settings, then API. Copy the Project URL and the anon (or publishable) key.
2. Paste both into `config.js`, between the quotes. Never paste the service_role or secret key.

## 3. Put it online
1. Drop the whole `fittobeme-app` folder onto Netlify Drop (app.netlify.com/drop). You get a web address.
2. In Supabase, open Authentication, then URL Configuration. Put that web address in Site URL and in Redirect URLs. Password reset emails need this.
3. Open the address and log in with your coach login.

## 4. Before real clients join
- Email: Supabase's built-in email sender only sends a few emails an hour. Either turn off "Confirm email" (Authentication, Sign In / Providers, Email), or connect your own email sender under Authentication, Emails. Password reset emails need a sender too.
- Backups and sleep: a free Supabase project can pause after a week with no use, and it has no automatic backups. Check the current plans before you depend on it.
- Test it: add yourself as a client with a second email, open the invite on your phone, tick a workout, then look at your coach side.

## Each new client
Clients > Add a client > fill in their details > write their plan > book their workouts > Copy invite and send it. The invite works once. On their phone they can use "Add to Home Screen" so it opens like any other app.

## If a client leaves
Pause access keeps the records and locks them out. Delete client removes their records for good. To remove the login as well, delete them under Authentication, Users in Supabase.
