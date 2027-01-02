# Hosting app.lynesign.com

Status: plan for Eugenio's approval. Nothing here is bought yet.

## Goal

A Pi at any customer's site reaches LyneSign at `https://app.lynesign.com`, and LyneSign stays up
when Eugenio's computer is off.

## Recommendation

Host on AWS, where Eugenio already runs another solution. One server for the app, and the media
kept outside it.

```
Browsers and Pis
      |  https
      v
Amazon Lightsail (us-east-1, N. Virginia)   Amazon S3
  Caddy       certificates, ports 80/443      lynesign-media     uploads and downloads go
  web         Next.js                          lynesign-backups   straight from browser and Pi
  worker      video processing, email
  postgres    not reachable from outside      Amazon SES: email
```

- **Server:** Lightsail Linux, 2 CPUs, 4 GB, 80 GB, with a static IP, running Ubuntu and Docker.
  A flat monthly price with 4 TB of transfer included. The worker needs ffmpeg, which the
  project's `Dockerfile` already gives it.
- **Media:** S3. The app is written for it.
- **Email:** SES over SMTP.
- **Access:** an IAM user of LyneSign's own that can reach only its two buckets. The other
  solution is not touched.

## Monthly cost

Prices as published on 2027-01-02. Check them when creating each service.

| Item | Cost |
| --- | --- |
| Server | $24 |
| Server snapshots, $0.05 per GB a month | about $1 to $4 |
| S3 storage, $0.023 per GB a month | about $2.30 per 100 GB |
| S3 downloads, first 100 GB a month | $0 |
| S3 downloads, each further 100 GB | about $9 |
| SES, $0.10 per 1,000 emails | cents |
| **Total to start** | **about $27** |

The free 100 GB is shared by everything in the AWS account, the other solution included.

A Pi downloads each file once and plays it from its card, so downloads grow with new content, not
with how often it plays.

## Compared with DigitalOcean and Cloudflare R2

| | AWS | DigitalOcean and R2 |
| --- | --- | --- |
| To start | about $27 | about $29 |
| 1 TB of media downloads a month | about $81 more | $0 more |
| Accounts | the one you have | three new ones |

AWS is the better choice now. If downloads become a real cost, the media alone can move to R2:
new settings and a copy of the files, with no code change.

## Work before launch (Claude)

1. **Production compose file.** The current one is for a developer's machine: its passwords are
   written in the file, and it opens the database (5433) and the file store (9000, 9001) to the
   network. The new `docker-compose.prod.yml` opens only 80 and 443 through Caddy, takes every
   secret from a `.env` kept on the server, has no MinIO, and creates the database roles with
   passwords from that `.env`.
2. **Limit repeated attempts.** Sign in, sign up, password reset, screen pairing codes and Pi
   license codes accept any number of tries today. Each gets a limit per address. This has to be
   in before the site is public.
3. **Release key in the image.** The web image must carry `player/release-key.pub`, or an
   uploaded Pi release cannot be checked.
4. **Nightly backup.** A database dump to `lynesign-backups`, kept 30 days, and a restore script.
5. **Build and run it all on this computer** with Docker before any server exists.
6. **Check S3.** Upload, download and delete against the real bucket, including a video upload
   from a browser and a Pi release upload.

## What you do

Payment and secret keys are yours to enter.

1. In Lightsail (us-east-1), create the server with a static IP and automatic snapshots on. In its
   firewall allow 80, 443, and SSH from your own address only.
2. In S3, create the two buckets with all public access blocked. In IAM, create a user limited to
   them, and an access key.
3. In SES (us-east-1), verify `lynesign.com`, request production access if the account does not
   have it yet, and create SMTP credentials.
4. At your domain's DNS: an `A` record `app` to the static IP, and the records SES shows.
5. Put the keys in the server's `.env`, not in chat. Keep `AUTH_SECRET` and
   `APP_ENCRYPTION_KEY` in your password manager too. A database restored without the same
   `APP_ENCRYPTION_KEY` cannot recognise any Pi.

The release signing key stays on your computer and never goes to the server.

## Launch steps

- [ ] Work items 1 to 5, merged
- [ ] Server, buckets, IAM user, SES, DNS records
- [ ] Work item 6
- [ ] Clone the `player-runtime` branch on the server with a read-only deploy key
- [ ] Start the stack, which applies the database migrations
- [ ] Add CORS to `lynesign-media`: origin `https://app.lynesign.com`, methods `GET`, `PUT`,
      `HEAD`, header `Content-Type`
- [ ] Run the seed with your email and a password you type there. It creates the plans and the
      first Owner
- [ ] Set `LYNESIGN_SERVER_URL=https://app.lynesign.com`, build a player release, upload it
- [ ] Move the test Pi: remove its `identity.json` and `settings.json`, restart the player, enter
      a new license code
- [ ] Prove it: upload a video, see it on the TV, unplug the network, plug it back in
- [ ] Restore last night's backup into a spare database once

## Running it

- **Update:** on the server, `git pull`, then
  `docker compose -f docker-compose.prod.yml up -d --build`. The site is down for a short moment
  while it restarts. Screens keep playing.
- **Watching:** a Route 53 health check or any uptime monitor on
  `https://app.lynesign.com/api/health` that emails you. Pi alerts work as they do today.
- **If the server dies:** start a new one from the latest snapshot, then load the latest nightly
  dump. Screens keep playing what they hold meanwhile.

## Assumptions

- Customers are in the United States first, then Portugal and Angola. The server stays in
  N. Virginia: Pis keep their media on the card, so mainly the dashboard feels the distance.
- The live site starts with an empty database. What is on your computer is demo data, so
  customers, media, sponsors and campaigns are entered again.
- Anyone may still register a trial account.
- The map keeps using OpenFreeMap, which is free for commercial use and comes with no uptime
  promise.

## Portugal and Angola

Hosting does not change. The app has work of its own to do first, which gets its own design:

- **Weather** comes from the US National Weather Service, so a screen abroad shows none.
- **Locations** outside the US have a time zone but no country and no place on the map.
- **Language:** the dashboard, the cards on screen and the trivia questions are in English.
- **Network campaigns** sent to chosen US states do not reach screens abroad. Those with no state
  chosen do.
- **Privacy:** Portugal is under the GDPR. The AWS data processing addendum covers what AWS holds,
  and you need a privacy notice. Check Angola's data protection law too.
- **Pis:** set the Wi-Fi country to `PT` or `AO` when preparing them.

## Not in this plan

A second server, a managed database, automatic deploys, and a CDN.
