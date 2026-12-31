# 5Track

A simple website to track the five daily prayers: Fajr, Dhuhr, Asr, Maghrib and Isha.

**Try it here: [5track-puce.vercel.app](https://5track-puce.vercel.app)**

## Why I made this

I didn't do too well in my Web Application class, so I started this project to relearn HTML, CSS, JavaScript and the rest by building something real.

Along the way, I realized that it was a bit too complex for where I'm at. But it was still something I really need in my life, so I didn't want to drop it. I decided to do at least a bit of the work myself, then let Claude handle all the complicated stuff.

And it led me to this! It's not the learning project I had planned, but it's one I actually use.

## What it does

- Shows the prayer times for your city, with a countdown to the next prayer
- Paints a living sky that follows the prayers: the sun rises at Fajr and sets at Maghrib, then comes a dark night with the real stars above your city and the moon as it looks tonight
- Leaves only the sky, a clock and the next prayer when nobody touches it for two minutes
- Lets you check off each prayer, and correct past days if you forgot
- Keeps count of the prayers you have to make up (qada)
- Fills a calendar as you go, with complete days in gold
- Lets you mark the days you are excused from praying, so they don't end your streak
- Counts your streak of complete days, with an animated person praying whose design changes as it grows
- Shows one reminder about prayer per day, from the Quran or Sahih al-Bukhari
- Works without an account, or with one to find your prayers on all your devices
- Works offline, and saves your changes when the internet is back
- Can be added to your phone's home screen like an app

To see the other skies, add one to the address, like [?sky=maghrib](https://5track-puce.vercel.app/?sky=maghrib). With [?sky=day](https://5track-puce.vercel.app/?sky=day), a whole day passes in two minutes, like behind the login page.

## How accounts are protected

- Your prayers, excused days, counters and city are encrypted. The keys are locked with your password and your recovery code, which are never saved, so a stolen database doesn't show them. Usernames are not encrypted
- Passwords are only kept as slow, salted hashes (scrypt), and the ones known from data leaks are refused
- A forgotten password can be replaced with the recovery code shown when you sign up. Without the password and the code, nobody can open the account, not even me
- Password guessing is limited, and other websites can't make changes in your name

The details are in [encryption.js](encryption.js) and [accounts.js](accounts.js).

## Built with

- HTML, CSS, JavaScript and [Bulma](https://bulma.io)
- WebGL for the sky, with the colors of the air from [a paper by Sébastien Hillaire](https://sebh.github.io/publications/egsr2020.pdf) and the stars of the [Yale Bright Star Catalogue](http://tdc-www.harvard.edu/catalogs/bsc5.html)
- [Node.js](https://nodejs.org) and [Express](https://expressjs.com) for the accounts
- SQLite for the database, hosted on [Turso](https://turso.tech)
- [Vercel](https://vercel.com) to put it online
- [Aladhan](https://aladhan.com/prayer-times-api) for the prayer times, and [Open-Meteo](https://open-meteo.com) for the city search
- [Al Quran Cloud](https://alquran.cloud/api) and [hadith-api](https://github.com/fawazahmed0/hadith-api) for the daily reminders
- [Have I Been Pwned](https://haveibeenpwned.com/Passwords) to refuse leaked passwords. It only receives the first 5 characters of the password's hash, never the password

## Run it on your computer

You need [Node.js](https://nodejs.org) 24 or newer. Download the project, open a terminal in its folder, then run:

```
npm install
npm start
```

Then open http://localhost:3000. Accounts and prayers are saved in a local file, `data/5track.db`, so there is nothing to set up.

To run the tests, use `npm test`.
