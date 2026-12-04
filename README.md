# Ms. Mishmash's Classes

Class resources and simulations for Ms. Mishmash's students, at https://classes.theclasstreasury.com

- `index.html`: the class site (class passwords for students, teacher sign-in for editing)
- `config.js`: the link to the Cloudflare Worker (the only setting to change)
- `sims/`: simulations and lessons (Make It to Payday, Can I Afford This Life?, Choose Your College, Marketing Fundamentals)
- `worker/worker.js`: the Cloudflare Worker that stores classes, checks class passwords and runs the college lookup. It is pasted into Cloudflare, not served from here.
- `SETUP.txt`: step-by-step setup

No passwords, keys or student information are kept in this repository.
