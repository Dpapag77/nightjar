'use strict';
/* Nightjar plain English: says what each check is looking for and what each result means,
   in words anyone can follow. Shown under the technical value; one switch hides it all. */

const plainOn = () => store.get('plain', true);
function applyPlain() { document.body.classList.toggle('plainOff', !plainOn()); }
function plainSwitchHtml() {
  return `<label class="plainSwitch"><span><b>Plain English</b><small>Explain every check and result</small></span>
    <span class="switch"><input type="checkbox" data-plain-toggle ${plainOn() ? 'checked' : ''}><i></i></span></label>`;
}
document.addEventListener('change', e => {
  if (!e.target.matches || !e.target.matches('[data-plain-toggle]')) return;
  store.set('plain', e.target.checked); applyPlain();
});

/* What each lookup is doing. Matched on the start of the step name. */
const PLAIN_STEPS = [
  ['Address check', 'Making sure the email address is written properly and isn’t a throwaway inbox.'],
  ['Archive history', 'Looking for old saved copies of the site, to see how long it has really been around.'],
  ['Certificate history', 'Reading a public log of the site’s security certificates. It often reveals other pages the owner runs.'],
  ['Check phone numbers', 'Checking what kind of phone numbers are in the message and where they’re from.'],
  ['Check link', 'Seeing where a link in the message really goes, without you opening it.'],
  ['Connection details', 'Asking your phone what network it’s on and whether that network has a password.'],
  ['DNS (website address lookups)', 'Checking that this network sends you to the real website when you type its name.'],
  ['DNS records', 'Looking the site up in the internet’s phone book, which turns names into computer addresses.'],
  ['Data breaches', 'Checking whether this email was in a company hack that has been made public.'],
  ['Email spoofing protection', 'Checking whether a stranger could send email pretending to be this site.'],
  ['Encrypted connections', 'Making sure nobody on this network is secretly reading your private traffic.'],
  ['Favicon fingerprint', 'Turning the site’s little tab icon into a code. Copycat sites often reuse the same icon.'],
  ['Follow redirects', 'Following the link through every stop until it lands somewhere.'],
  ['Hosting', 'Finding out which company’s computers the site runs on.'],
  ['Link anatomy', 'Taking the link apart to look for tricks, like a fake name in front of the real one.'],
  ['Login page', 'Checking whether this network is quietly sending you somewhere you didn’t ask for.'],
  ['Number analysis', 'Working out the country and type of phone number. This works with no internet.'],
  ['Open ports', 'Checking which “doors” this computer has left open to the internet.'],
  ['Owner & location', 'Finding out who runs this internet address and roughly where it is.'],
  ['Pull out links', 'Picking out every link, phone number and wallet address in the message.'],
  ['Registration', 'Looking up when the website name was bought and through which company.'],
  ['Registry record', 'Looking up the official record of who was given this internet address.'],
  ['Reverse DNS', 'Asking what name this internet address goes by.'],
  ['Router exposure', 'Checking whether the Wi-Fi box has risky doors open to people on the network.'],
  ['Scan the wording', 'Reading the message for phrases scammers use, like rushing you or asking for gift cards.'],
  ['Website & live certificate', 'Visiting the site for you to see if it’s up and has valid security.'],
  ['Your public address', 'Seeing how you look to the websites you visit from this network.']
];
function plainStep(name) { const h = PLAIN_STEPS.find(([k]) => String(name).startsWith(k)); return h ? h[1] : ''; }

const PORT_PLAIN = {
  21: 'old-style file sharing', 22: 'remote control for tech people', 23: 'very old remote control with no privacy', 25: 'sending email',
  53: 'the internet phone book', 80: 'a normal website', 110: 'reading email', 143: 'reading email', 443: 'a secure website', 445: 'Windows file sharing',
  554: 'live video', 1433: 'a database', 3306: 'a database', 3389: 'Windows remote control', 5000: 'a home storage box or smart device', 5432: 'a database',
  5900: 'screen sharing', 6379: 'a database', 7547: 'lets the internet company manage the router', 8000: 'a website or camera', 8080: 'a website or admin page',
  8443: 'a secure admin page', 8554: 'live video', 27017: 'a database'
};
const plainPorts = v => {
  const known = [...new Set(String(v).match(/\b\d{2,5}\b/g) || [])].filter(p => PORT_PLAIN[p]).slice(0, 6);
  return 'A port is a numbered door into a computer. ' + (known.length ? 'Open here: ' + known.map(p => `${p} is ${PORT_PLAIN[p]}`).join('; ') + '.' : /none/i.test(v) ? 'None were seen open.' : 'Fewer open doors is safer.');
};

/* What each result means. Key is "Group/Label" or just "Label". A function gets the value. */
const PLAIN = {
  'IP addresses': v => /^none/.test(v) ? 'No computer answers to this name, so there’s no working website here.' : 'The number for the computer the site runs on, like a street address.',
  'Alias (CNAME)': 'This name is a nickname that points at another one.',
  'Mail servers': v => /^none/.test(v) ? 'This name isn’t set up to receive email.' : 'The computers that receive its email. It means this name can get mail.',
  'Nameservers': 'The company that keeps this site’s listing in the internet phone book.',
  'SPF': v => v === 'missing' ? 'There’s no list of who may send email as this site, so faking it is easier.' : 'A list of who is allowed to send email as this site. Having one is good.',
  'DMARC': v => v === 'missing' ? 'Nothing tells inboxes to block fake email from this name. Be extra careful with mail claiming to be from it.'
    : /p=none/i.test(v) ? 'It watches for fake email but doesn’t block it.' : 'Tells inboxes to stop fake email that uses this name. That’s good.',
  'Registrar': 'The shop where the website name was bought. It isn’t the owner.',
  'Created': 'The day the name was first bought.',
  'Age': v => { const d = parseInt(v, 10); return !isFinite(d) ? 'How long the name has existed.' : d < 90 ? 'Brand new. Scam sites are often only days or weeks old, so be careful.' : d < 365 ? 'Less than a year old. Not proof of anything, but worth a second look.' : 'It’s been around a while. Most scam sites don’t last this long.'; },
  'Expires': 'When the owner has to renew the name. Close dates are normal.',
  'Last changed': 'When the ownership record was last edited.',
  'Registration/Status': 'Locks on the name. “Transfer prohibited” is normal and helps stop theft.',
  'Certificates logged': 'How many security certificates it has ever had. A big number is normal for a busy site.',
  'First certificate': 'The first time it was set up for secure visits.',
  'Issuers seen': 'The companies that vouched for its security. Free ones like Let’s Encrypt are normal.',
  'Certificates/Source': 'The public log this came from.',
  'Subdomains found': 'Other addresses that belong to the same site, like shop. or mail. in front of the name.',
  'Redirects': 'The stops you’d pass through before reaching the page.',
  'Web/Status': v => /^2/.test(v) ? 'The site is up and working.' : /^3/.test(v) ? 'The site sends you somewhere else.' : /^4/.test(v) ? 'The site answered but refused, or the page is missing.' : /^5/.test(v) ? 'The site is having problems.' : 'How the site answered.',
  'Final URL': 'The page you’d really end up on.',
  'Server': 'The software the site runs on.',
  'Page title': 'The name the page gives itself. Anyone can write anything here.',
  'Built with': 'The tool used to make the site.',
  'Security headers': 'Extra safety settings. Lots of honest sites skip some, so don’t panic over missing ones.',
  'Tracking / ad ID': 'An ad or visitor-counting number. Two sites with the same one likely have the same owner.',
  'Issuer': 'Who vouched for the site’s security. This means the connection is private, not that the site is honest.',
  'Valid': 'The dates its security is good for. Expired is a warning sign.',
  'Fingerprint (SHA-256)': 'A unique code for this certificate, for comparing later. You can ignore it.',
  'Other domains on this certificate': 'Sites sharing the same security. They may have the same owner or just the same host.',
  'Favicon hash (Shodan/FOFA)': 'A code made from the site’s tab icon. It helps find copies of the site.',
  'First archived': 'The oldest saved copy. An old date usually means an established site.',
  'Last archived': 'The most recent saved copy.',
  'Archive': 'Tap to see what the site used to look like.',
  'Reverse name': 'The name this address goes by. It often shows which company runs it.',
  'Network/Network': 'The internet company or host this address belongs to.',
  'Prefix': 'The block of addresses this one is part of. You can ignore it.',
  'Organisation': 'The company using this address.',
  'Location (approx.)': 'A rough guess at the city, and often wrong. It never shows someone’s home.',
  'Network name': 'The owner’s nickname for this group of addresses.',
  'Range': 'The first and last address in the group.',
  'Registry/Country': 'Where the owner is registered, not always where the computer sits.',
  'Abuse contact': 'Where to report scams or attacks coming from this address.',
  'Holder': 'Who the address was officially given to.',
  'Open ports/Ports': plainPorts, 'Open ports/Shodan ports': plainPorts, 'Router/Open ports': plainPorts,
  'Shodan': 'Shodan is a search engine for computers instead of web pages. It found nothing here lately.',
  'Shodan tags': 'Labels Shodan gives this computer, like “cloud” or “vpn”.',
  'Software': 'Programs this computer appears to be running.',
  'Known CVEs': 'Publicly known weak spots in its software. It might have them. It isn’t proof.',
  'Mailbox name': 'The part before the @.',
  'Domain': 'The part after the @. For a real company it should be their real website name.',
  'Host': 'The website name inside the link.',
  'Registered domain': 'The real site you’d be on. Trust this part, not the words before it.',
  'Hops': 'Every stop the link makes. Scam links often bounce around to hide the end.',
  'Lands on': 'Where you’d really end up.',
  'Page also redirects to': 'The page then moves you again to this address.',
  'Expanded by': 'The service used to uncover the short link.',
  'International': 'The full number including the country code.',
  'National': 'The number as you’d dial it inside that country.',
  'Number/Country': 'Where the number is registered. Scammers can fake the number you see.',
  'Line type': v => /voip|internet/i.test(v) ? 'An internet number. They’re cheap and easy to throw away, so scammers like them. Lots of businesses use them too.' : 'The kind of phone line this is.',
  'Valid number': v => v === 'no' ? 'This can’t be a real working number.' : 'It’s a possible real number. That doesn’t mean the caller is honest.',
  'Scam reports': 'Opens a web search for complaints about this number.',
  'Who owns it': 'Opens a web search for the owner.',
  'Connection/Type': 'How you’re connected.', 'Connection/Network': 'The Wi-Fi name.',
  'Security': 'The lock on this Wi-Fi. WPA2 or WPA3 is good. “Open” means no lock.',
  'Your local IP': 'Your phone’s number inside this network. Outsiders can’t see it.',
  'Router': 'The Wi-Fi box’s own number on this network.',
  'DNS servers': 'Who looks up website names for you here.',
  'VPN': 'A VPN hides what you do from the network you’re on.',
  'Public address/IP': 'The number websites see when you visit from here.',
  'Provider': 'The internet company behind this Wi-Fi.',
  'Admin page': 'The router’s settings page. It needs a password that isn’t the one it came with.'
};
/* For groups where every row is a different name or number. */
const PLAIN_GROUPS = {
  'Hosting': 'Whose computers the site lives on. Big names like Amazon, Google or Cloudflare host good and bad sites alike.',
  'Breaches': 'Each one is a company that got hacked with this email in the stolen data. Change any password you used there.',
  'Registered lookalikes': 'Names that look like the real one and already belong to somebody. Not all are scams.',
  'Links': 'Where each link really goes.',
  'Numbers': 'Phone numbers found in the message and what kind they are.',
  'Crypto wallets': 'An address for sending crypto. Money sent there can’t be pulled back.',
  'Contents': 'What was found inside the message.',
  'Encryption': 'Who vouches for each site’s security on this network. The wrong name could mean someone is snooping.',
  'Clues': 'Small details that can tie this site to others with the same owner.',
  'Mail security': 'Whether somebody else could send email pretending to be this site.'
};
function plainFinding(group, label, value) {
  const p = PLAIN[`${group}/${label}`] ?? PLAIN[label];
  if (typeof p === 'function') return p(String(value ?? ''));
  return p || (/verification token$/.test(label) ? 'Proof the owner uses this outside service.' : '');
}
const PLAIN_NODES = {
  domain: 'A website name.', sub: 'A smaller section of a website, with its own address.', ip: 'The number of a computer on the internet.',
  asn: 'An internet company’s network.', ns: 'Keeps the site’s listing in the internet phone book.', mx: 'A computer that receives email.',
  org: 'A company tied to this.', clue: 'A detail that can connect sites with the same owner.', email: 'An email address.',
  url: 'A link.', phone: 'A phone number.', msg: 'The message you checked.'
};
const plainP = t => t ? `<p class="plain">${esc(t)}</p>` : '';

/* ---------- guide screen ---------- */
const GUIDE = [
  ['Pivot', 'Type in a website, email, link or phone number. Nightjar looks it up in public records and tells you if it seems safe.', 'You got a strange link, or want to check a shop before paying.', 'A low score isn’t a promise that it’s safe.', 'pivot'],
  ['Message check', 'Paste a text or email. It looks for scam wording and checks the links without you opening them.', '“Your package is on hold” or “your account is locked.”', 'A clever new scam can slip through.', 'msg'],
  ['Scan QR', 'Shows where a QR code goes before you open it.', 'Codes on parking meters, flyers or restaurant tables.', 'It can’t tell if a sticker was put over the real code.', 'qr'],
  ['Copycats (Hunt)', 'Finds website names that look almost like a real one, such as a zero in place of an “o”.', 'You run a business, or want to see who’s imitating your bank.', 'Owning a similar name isn’t proof of a scam.', 'hunt'],
  ['Watch', 'Keeps checking a site or email and tells you when something changes.', 'You want to know if your email turns up in a new hack.', 'It only knows about hacks that have been made public.', 'watch'],
  ['Wi-Fi safe?', 'Checks whether the network you’re on is messing with your connection.', 'Hotels, airports and coffee shops.', 'It can’t see everything the owner of the network does.', 'wifi'],
  ['Sweep room', 'Looks for hidden cameras, recorders and trackers using Wi-Fi, Bluetooth, the camera and the magnet sensor.', 'Rentals and hotel rooms.', 'A camera that is switched off or records to a card can hide from it.', 'room'],
  ['Spyware', 'Goes through your apps for known spy apps and apps with too much power.', 'Your phone acts odd, or someone else had it.', 'It can’t see every kind of spying.', 'phone'],
  ['Shadow clock', 'Works out what time a photo was taken from its shadows.', 'Someone claims a photo was taken at a certain time.', 'It needs the right place and date.', 'shadow'],
  ['Home lockdown', 'Lists what’s on your home Wi-Fi, shows what’s risky, and tells you what to do if something goes wrong.', 'Set it up on a calm day, before you need it.', 'It gives you the steps. It can’t block an attack for you.', 'lockdown']
];
const GLOSSARY = [
  ['Risk score', '0 is calm, 100 is bad. It adds up the warning signs. It’s a guide, not a verdict.'],
  ['Domain', 'A website’s name, like example.com.'],
  ['IP address', 'The number of a computer on the internet, like a street address.'],
  ['DNS', 'The internet’s phone book. It turns names into numbers.'],
  ['Certificate', 'What puts the lock on a website. It means private, not honest.'],
  ['Port', 'A numbered door into a computer.'],
  ['Router', 'The box that makes your Wi-Fi.'],
  ['Phishing', 'Tricking you into giving up a password or money by pretending to be someone else.'],
  ['Breach', 'A company got hacked and people’s details got out.'],
  ['Hash or SHA-256', 'A fingerprint for a file or page. If anything changes, the fingerprint changes.'],
  ['dBm', 'Signal strength. Closer to zero means closer to you: −45 is very near, −80 is far.'],
  ['µT (microtesla)', 'How strong a magnet is. A sudden jump can mean electronics are hidden there.'],
  ['Two-step login', 'A second check, like a code, after your password. It stops most break-ins.'],
  ['Pivot', 'Taking one clue and following it to the next.']
];
function openGuide() { S.pivot.view = 'guide'; if (S.tab !== 'pivot') go('pivot'); else { enterAnim(); render(); window.scrollTo(0, 0); } }
function renderGuide() {
  view().innerHTML = `
    <button class="btn ghost sm" id="gBack">← Home</button>
    <div class="kicker" style="margin-top:14px">In plain English</div>
    <h1>What is all this?</h1>
    <p class="mute">Nightjar checks things against public records and tells you what looks wrong. You don’t need to understand the numbers to use it.</p>
    ${plainSwitchHtml()}
    <h2>What each tool does</h2>
    ${GUIDE.map(([t, what, when, limit, act]) => `<div class="card guideCard"><div class="head"><h3>${esc(t)}</h3><button class="btn sm" data-guide="${act}" aria-label="Open ${esc(t)}">Open</button></div>
      <p>${esc(what)}</p><dl><dt>Good for</dt><dd>${esc(when)}</dd><dt>Remember</dt><dd>${esc(limit)}</dd></dl></div>`).join('')}
    <h2>Words you’ll see</h2>
    <div class="card"><dl class="gloss">${GLOSSARY.map(([w, m]) => `<dt>${esc(w)}</dt><dd>${esc(m)}</dd>`).join('')}</dl></div>`;
  const home = () => { S.pivot.view = 'home'; render(); window.scrollTo(0, 0); };
  $('#gBack').onclick = home;
  $$('[data-guide]').forEach(b => b.onclick = () => { S.pivot.view = 'home'; quickAction(b.dataset.guide); });
}
