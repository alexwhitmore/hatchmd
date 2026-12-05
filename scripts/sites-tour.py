"""Screenshots of published sites with realistic content: a blog with email
updates, a portfolio, docs, a careers site and a roadmap.

Needs the server setup from scripts/check.sh (server on :8787 with
HATCH_SITES_HOST=sites.localhost:8787 and HATCH_MAIL=log, app built against it).
Usage: OUTBOX=<outbox.jsonl> python3 scripts/sites-tour.py <app-url> <out-dir>
"""
import base64, io, json, os, re, sys, time
from PIL import Image, ImageDraw, ImageFilter
from playwright.sync_api import sync_playwright
from hatch_browser import choose, launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
OUT = sys.argv[2]
OUTBOX = os.environ.get('OUTBOX', '')
os.makedirs(OUT, exist_ok=True)
stamp = int(time.time())
HOST = 'sites.localhost:8787'


def cover(seed, w=1600, h=900):
    """An abstract landscape: a sky gradient and a few soft hills"""
    palettes = [
        ((244, 214, 186), (214, 120, 92), [(120, 72, 70), (86, 52, 58), (52, 36, 44)]),
        ((206, 226, 236), (128, 168, 196), [(84, 122, 140), (58, 92, 112), (36, 60, 78)]),
        ((236, 230, 206), (196, 182, 120), [(120, 130, 88), (86, 100, 66), (54, 66, 46)]),
        ((232, 220, 240), (160, 140, 196), [(104, 92, 140), (74, 64, 106), (46, 40, 72)]),
        ((240, 236, 228), (200, 188, 170), [(150, 132, 112), (110, 96, 82), (70, 62, 56)]),
    ]
    top, bottom, hills = palettes[seed % len(palettes)]
    im = Image.new('RGB', (w, h))
    d = ImageDraw.Draw(im)
    for y in range(h):
        t = y / h
        d.line([(0, y), (w, y)], fill=tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    d.ellipse([w * 0.62, h * 0.18, w * 0.62 + 150, h * 0.18 + 150], fill=(255, 246, 228))
    import math
    for k, col in enumerate(hills):
        base = h * (0.55 + k * 0.13)
        pts = [(0, h)] + [(x, base - 60 * math.sin((x / w) * (2.2 + k + seed * 0.3) * math.pi + seed + k)) for x in range(0, w + 20, 20)] + [(w, h)]
        d.polygon(pts, fill=col)
    im = im.filter(ImageFilter.GaussianBlur(1.2))
    buf = io.BytesIO(); im.save(buf, 'JPEG', quality=82)
    return buf.getvalue()


def shot(page, name, full=False, el=None):
    page.wait_for_timeout(300)
    (el or page).screenshot(path=f'{OUT}/{name}.png', **({'full_page': full} if not el else {}))
    print('saved', name)


def mails():
    return [json.loads(l) for l in open(OUTBOX)] if OUTBOX and os.path.exists(OUTBOX) else []


def account(b, who):
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}, device_scale_factor=2)
    p = ctx.new_page()
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    email = f'{who.split()[0].lower()}{stamp}@example.com'
    p.evaluate(f"__hatch.signUp({json.dumps(who)}, '{email}', 'correct horse battery')"); p.wait_for_timeout(500)
    return p, email


def seed(p, files, images=None):
    for path, text in files.items():
        p.evaluate(f"__hatch.state.vault.write({json.dumps(path)}, {json.dumps(text)})")
    for path, data in (images or {}).items():
        b64 = base64.b64encode(data).decode()
        p.evaluate(f"__hatch.state.vault.fs.writeBinary({json.dumps(path)}, Uint8Array.from(atob('{b64}'), c => c.charCodeAt(0)))")
    if images: p.evaluate("__hatch.state.vault.syncFromDisk()")
    p.wait_for_timeout(500)


def publish(p, title, kind, folder, slug, before=None):
    p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')
    p.locator('.h-publish').get_by_label('Title', exact=True).fill(title)
    p.get_by_role('radio', name=kind).click()
    if before: before(p)
    p.locator('.h-publish-folders label', has_text=folder).locator('input').check()
    p.get_by_label('Address').fill(slug)
    p.get_by_role('button', name='Publish', exact=True).click()
    p.wait_for_selector('.h-publish-url', timeout=30000)
    return f'http://{slug}.{HOST}/'


def reader(b, w=1280, h=860, phone=False):
    if phone:
        return b.new_context(**pw_devices['iPhone 13']).new_page()
    return b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2).new_page()


# ---------------------------------------------------------------- content

BLOG = {
    'Blog/index.md': '---\ndescription: Notes on slow software, small teams and the tools that last.\n---\n# Field notes\n\nNotes on slow software, small teams and the tools that last. A new post most Sundays.\n',
    'Blog/About.md': '# About\n\nI\'m Maya. I build developer tools and write about the craft of making things that keep working.\n',
    'Blog/Posts/Plain text outlives apps.md': '---\ndate: 2026-11-22\ntags: [tools, writing]\ncover: "[[ridge.jpg]]"\ndescription: Every notes app I used in 2012 is gone. My markdown files are still here.\n---\n# Plain text outlives apps\n\nEvery notes app I used in 2012 is gone. Three of them were acquired, two shut down, one turned into a chat product. My markdown files are still here, and they open in anything.\n\n## What actually lasts\n\n- **Files you can see.** A folder on disk beats a database you can\'t open.\n- **Formats with many readers.** Markdown, CSV, JSON, PNG.\n- **Links by name.** `[[Weekly review]]` survives a rename better than a URL.\n\n> [!tip] A rule of thumb\n> If you can\'t `grep` it, you don\'t own it.\n\n## The cost\n\nPlain text is not free. You give up some layout, real-time collaboration needs more work, and big tables get awkward. For most of what I write, that trade is worth it.\n',
    'Blog/Posts/Weekly review in 20 minutes.md': '---\ndate: 2026-11-15\ntags: [habits]\ncover: "[[lake.jpg]]"\ndescription: A checklist I run every Friday afternoon, and why it stays short.\n---\n# Weekly review in 20 minutes\n\nA checklist I run every Friday afternoon. It stays short on purpose: if it takes an hour, I skip it.\n\n1. Clear the inbox to zero\n2. Look at next week\'s calendar\n3. Pick three things that matter\n4. Write one paragraph about the week\n',
    'Blog/Posts/Small teams ship calmer.md': '---\ndate: 2026-11-08\ntags: [teams]\ncover: "[[meadow.jpg]]"\ndescription: What changed when we went from eleven people to four.\n---\n# Small teams ship calmer\n\nWhat changed when we went from eleven people to four. Fewer meetings, yes, but mostly fewer handoffs.\n',
    'Blog/Posts/The case for boring databases.md': '---\ndate: 2026-10-31\ntags: [tools, engineering]\ncover: "[[dusk.jpg]]"\ndescription: SQLite on one server carried us further than any cluster.\n---\n# The case for boring databases\n\nSQLite on one server carried us further than any cluster we ran before it.\n',
}
BLOG_IMG = {'Blog/Posts/ridge.jpg': cover(0), 'Blog/Posts/lake.jpg': cover(1), 'Blog/Posts/meadow.jpg': cover(2), 'Blog/Posts/dusk.jpg': cover(3)}

PORTFOLIO = {
    'Portfolio/index.md': '---\ndescription: Product designer in Lisbon. Interfaces for tools people use all day.\n---\n# Jun Park\n\nProduct designer in Lisbon. I make interfaces for tools people use all day: editors, dashboards, internal apps. Currently independent and booking for February.\n',
    'Portfolio/About.md': '# About\n\nTen years designing software. Before that, print and type. I work best with small teams that ship weekly.\n\n**Email:** jun@example.com\n',
    'Portfolio/Work/Ledger.md': '---\ntype: project\norder: 1\ncover: "[[ledger.jpg]]"\ndescription: Accounting for freelancers, redesigned around one screen.\n---\n# Ledger\n\nAccounting for freelancers, redesigned around one screen.\n\n## The problem\n\nPeople opened Ledger once a quarter, at tax time, and got lost every time.\n\n## What we did\n\n- Collapsed six screens into one timeline\n- Wrote every label in plain words\n- Cut onboarding from 9 steps to 3\n\n## Results\n\n| Metric | Before | After |\n| --- | --- | --- |\n| Monthly active | 18% | 41% |\n| Support tickets | 320/mo | 95/mo |\n',
    'Portfolio/Work/Tidewater.md': '---\ntype: project\norder: 2\ncover: "[[tide.jpg]]"\ndescription: A field app for coastal survey crews, built to work offline.\n---\n# Tidewater\n\nA field app for coastal survey crews, built to work offline.\n',
    'Portfolio/Work/Kiln.md': '---\ntype: project\norder: 3\ncover: "[[kiln.jpg]]"\ndescription: Brand and booking site for a ceramics studio.\n---\n# Kiln\n\nBrand and booking site for a ceramics studio.\n',
    'Portfolio/Work/Margin.md': '---\ntype: project\norder: 4\ncover: "[[margin.jpg]]"\ndescription: A reading app that keeps your highlights as files.\n---\n# Margin\n\nA reading app that keeps your highlights as files.\n',
}
PORT_IMG = {'Portfolio/Work/ledger.jpg': cover(4), 'Portfolio/Work/tide.jpg': cover(1), 'Portfolio/Work/kiln.jpg': cover(0), 'Portfolio/Work/margin.jpg': cover(3)}

DOCS = {
    'Docs/index.md': '---\norder: 0\n---\n# Larkspur docs\n\nLarkspur is a small job queue for SQLite. One file, no broker, at-least-once delivery.\n',
    'Docs/Getting started.md': '---\norder: 1\n---\n# Getting started\n\nInstall the package and open a queue next to your database.\n\n```bash\nnpm install larkspur\n```\n\n```ts\nimport { open } from \'larkspur\'\n\nconst q = open(\'app.db\')\nawait q.add(\'email\', { to: \'sam@example.com\' })\n```\n\n> [!note] One writer\n> SQLite allows one writer at a time. Larkspur batches writes so this rarely matters below 2,000 jobs a second.\n\n## Run a worker\n\n```ts\nq.work(\'email\', async (job) => {\n  await send(job.data)\n})\n```\n\nSee [[Retries]] for what happens when a job throws.\n',
    'Docs/Retries.md': '---\norder: 2\n---\n# Retries\n\nA job that throws is tried again with backoff.\n\n| Attempt | Delay |\n| --- | --- |\n| 1 | 10 s |\n| 2 | 1 min |\n| 3 | 10 min |\n| 4 | 1 h |\n\nThe delay for attempt $n$ is $10 \\cdot 6^{n-1}$ seconds, capped at one hour.\n\n## Dead jobs\n\nAfter the last attempt a job moves to `dead`. Nothing is deleted.\n',
    'Docs/Scheduling.md': '---\norder: 3\n---\n# Scheduling\n\nRun a job later with `at`, or on a schedule with `every`.\n\n```ts\nawait q.add(\'digest\', {}, { every: \'1d\', at: \'08:00\' })\n```\n',
    'Docs/Deploying.md': '---\norder: 4\n---\n# Deploying\n\nLarkspur needs a disk that survives restarts. Fly volumes, Render disks and a plain VPS all work.\n',
}

CAREERS = {
    'Careers/index.md': '# Build tools people keep\n\nNorthwind makes accounting software for small businesses. We\'re 34 people across eight time zones, profitable, and hiring carefully.\n',
    'Careers/Jobs/Senior product designer.md': '---\nteam: Design\nlocation: Remote (Europe)\nemployment: Full-time\nsalary: €85k to €105k\nquestions:\n  - Tell us about a design you shipped that changed your mind about something.\n---\n# Senior product designer\n\nYou\'ll own the design of invoicing, the part of Northwind people use most.\n\n## What you\'ll do\n\n- Talk to customers every week\n- Design, prototype and help ship changes\n- Keep our design system small and sharp\n\n## You might be a fit if\n\n- You have five or more years designing software people use for work\n- You write clearly\n- You like small teams and short loops\n\n## How we hire\n\n1. A 30 minute call with the hiring manager\n2. A paid, one-day project\n3. Two conversations with the team\n\nWe reply to every application within a week.\n',
    'Careers/Jobs/Backend engineer, payments.md': '---\nteam: Engineering\nlocation: Remote (Americas)\nemployment: Full-time\nsalary: $150k to $185k\n---\n# Backend engineer, payments\n\nMove money safely for 40,000 businesses.\n',
    'Careers/Jobs/Frontend engineer.md': '---\nteam: Engineering\nlocation: Remote\nemployment: Full-time\nsalary: $140k to $170k\n---\n# Frontend engineer\n\nMake a big React app feel small and fast.\n',
    'Careers/Jobs/Site reliability engineer.md': '---\nteam: Engineering\nlocation: Toronto, ON\nemployment: Full-time\n---\n# Site reliability engineer\n\nKeep Northwind up during tax season.\n',
    'Careers/Jobs/Customer support specialist.md': '---\nteam: Support\nlocation: Remote (US)\nemployment: Full-time\nsalary: $62k to $72k\n---\n# Customer support specialist\n\nHelp owners close their books.\n',
    'Careers/Jobs/Content marketer.md': '---\nteam: Marketing\nlocation: Remote\nemployment: Contract\n---\n# Content marketer\n\nWrite guides small businesses actually read.\n',
}
CANDIDATES = [
    ('Senior product designer', 'Priya Natarajan', 'Applied', '2026-11-27'),
    ('Senior product designer', 'Tomás Herrera', 'Screen', '2026-11-24'),
    ('Senior product designer', 'Lena Vogel', 'Interview', '2026-11-18'),
    ('Backend engineer, payments', 'Marcus Bell', 'Applied', '2026-11-28'),
    ('Backend engineer, payments', 'Aiko Tanaka', 'Interview', '2026-11-16'),
    ('Backend engineer, payments', 'Omar Haddad', 'Offer', '2026-11-04'),
    ('Frontend engineer', 'Grace Okafor', 'Screen', '2026-11-22'),
    ('Frontend engineer', 'Daniel Kim', 'Rejected', '2026-11-10'),
    ('Customer support specialist', 'Rosa Medina', 'Hired', '2026-10-28'),
]

ROADMAP = {
    'Roadmap/index.md': '# Northwind roadmap\n\nWhat we\'re working on, what\'s next, and what just shipped. Vote for what matters to you.\n',
    'Roadmap/Items/Bank feeds for Canada.md': '---\nstatus: In progress\n---\n# Bank feeds for Canada\n\nImport from RBC, TD and Scotiabank automatically.\n',
    'Roadmap/Items/Recurring invoices.md': '---\nstatus: In progress\n---\n# Recurring invoices\n\nSend the same invoice every month without thinking about it.\n',
    'Roadmap/Items/Multi-currency.md': '---\nstatus: Planned\n---\n# Multi-currency\n\nBill in one currency, report in another.\n',
    'Roadmap/Items/Mobile receipts.md': '---\nstatus: Planned\n---\n# Mobile receipts\n\nSnap a receipt, match it to a transaction.\n',
    'Roadmap/Items/Payroll.md': '---\nstatus: Under review\n---\n# Payroll\n\nRun payroll for small teams in the US.\n',
    'Roadmap/Items/Client portal.md': '---\nstatus: Under review\n---\n# Client portal\n\nLet clients see and pay every invoice in one place.\n',
    'Roadmap/Items/Dark mode.md': '---\nstatus: Done\n---\n# Dark mode\n\nEasier on the eyes at month end.\n',
    'Roadmap/Items/CSV export.md': '---\nstatus: Done\n---\n# CSV export\n\nEvery report, as a spreadsheet.\n',
    'Roadmap/Changelog/Dark mode is here.md': '---\ndate: 2026-11-20\n---\n# Dark mode is here\n\nNorthwind now follows your system theme. Switch it in Settings, Appearance.\n',
    'Roadmap/Changelog/Export any report.md': '---\ndate: 2026-11-06\n---\n# Export any report\n\nEvery report has a Download button now.\n',
    'Roadmap/Contact.md': '# Contact sales\n\n```form\ntitle: Talk to sales\nfolder: Leads\nfields:\n  - Name*\n  - Work email (email)*\n  - Company size (1 to 10 | 11 to 50 | 51 to 200 | 200+)\n  - What are you looking for? (long)\nbutton: Request a call\n```\n',
}
VOTES = {'Multi-currency': 5, 'Payroll': 4, 'Mobile receipts': 3, 'Client portal': 2, 'Bank feeds for Canada': 2, 'Recurring invoices': 1}

# ---------------------------------------------------------------- run

with sync_playwright() as pw:
    pw_devices = pw.devices
    b = launch(pw, args=['--no-sandbox'])

    # -- Blog with email updates
    p, owner = account(b, 'Maya Chen')
    seed(p, BLOG, BLOG_IMG)
    site = publish(p, 'Field notes', 'Blog', 'Blog', f'fieldnotes-{stamp}')
    p.get_by_role('switch', name='Show a subscribe form on the site').click(); p.wait_for_timeout(300)
    p.get_by_role('button', name='Publish changes').click(); p.wait_for_timeout(2500)
    v = reader(b)
    v.goto(site); v.wait_for_selector('main')
    shot(v, 'site-blog-home', full=True)
    v.goto(site + 'blog/about/'); v.wait_for_selector('main h1')
    shot(v, 'site-blog-about')
    v.goto(site); v.wait_for_selector('main')
    v.click('text=Plain text outlives apps'); v.wait_for_selector('article, main h1')
    shot(v, 'site-blog-post', full=True)
    # three readers subscribe and confirm
    for who in ['ana@example.com', 'ben@example.com', 'cleo@example.com']:
        r = reader(b); r.goto(site)
        r.get_by_label('Email address').fill(who); r.get_by_role('button', name='Subscribe').click(); r.wait_for_load_state()
        if who.startswith('ana'): shot(r, 'site-blog-subscribed')
        conf = [m for m in mails() if m['to'] == who and 'Confirm' in m['subject']]
        r.goto(re.search(r'https?://\S+', conf[-1]['text']).group(0))
        r.get_by_role('button', name='Yes, subscribe').click(); r.wait_for_load_state()
        r.context.close()
    acct = [m for m in mails() if m['to'] == owner and 'Confirm your email' in m['subject']]
    r = reader(b); r.goto(re.search(r'https?://\S+', acct[0]['text']).group(0)); r.wait_for_load_state(); r.context.close()
    p.evaluate("__hatch.openSettings('account')"); p.wait_for_timeout(200); p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-newsletter-count')
    p.get_by_role('button', name='Send a post').click(); p.wait_for_selector('.h-newsletter-send')
    choose(p.get_by_label('Post to send'), 'Plain text outlives apps', exact=False)
    shot(p, 'app-newsletter-send', el=p.locator('.h-publish-section', has_text='Email updates'))
    p.get_by_role('button', name='Send to 3 people').click()
    p.get_by_role('button', name='Send', exact=True).click(); p.wait_for_timeout(1500)
    shot(p, 'app-publish-blog')
    got = [m for m in mails() if m['to'] == 'ana@example.com' and m['subject'] == 'Plain text outlives apps']
    if got:
        e = b.new_context(viewport={'width': 760, 'height': 900}, device_scale_factor=2).new_page()
        e.set_content(got[-1]['html']); e.wait_for_timeout(500)
        shot(e, 'email-newsletter', full=True)
    ph = reader(b, phone=True); ph.goto(site); ph.wait_for_selector('main')
    shot(ph, 'site-blog-phone')
    p.context.close()

    # -- Portfolio
    p, _ = account(b, 'Jun Park')
    seed(p, PORTFOLIO, PORT_IMG)
    site = publish(p, 'Jun Park', 'Portfolio', 'Portfolio', f'junpark-{stamp}')
    v = reader(b); v.goto(site); v.wait_for_selector('main')
    shot(v, 'site-portfolio-home', full=True)
    v.click('text=Ledger'); v.wait_for_selector('main h1')
    shot(v, 'site-portfolio-project', full=True)
    p.context.close()

    # -- Docs
    p, _ = account(b, 'Larkspur')
    seed(p, DOCS)
    site = publish(p, 'Larkspur', 'Docs', 'Docs', f'larkspur-{stamp}')
    v = reader(b); v.goto(site + 'docs/getting-started/'); v.wait_for_selector('main')
    shot(v, 'site-docs-page')
    v.goto(site + 'docs/retries/'); v.wait_for_selector('main'); v.wait_for_timeout(300)
    v.keyboard.press('/'); v.keyboard.type('retry'); v.wait_for_timeout(400)
    shot(v, 'site-docs-search')
    p.context.close()

    # -- Careers
    p, _ = account(b, 'Northwind')
    seed(p, CAREERS)
    site = publish(p, 'Northwind careers', 'Careers', 'Careers', f'northwind-jobs-{stamp}')
    v = reader(b); v.goto(site); v.wait_for_selector('.job-board')
    shot(v, 'site-careers-board', full=True)
    v.click('text=Senior product designer'); v.wait_for_selector('.apply form')
    shot(v, 'site-careers-job', full=True)
    v.get_by_label('Full name').fill('Priya Natarajan'); v.get_by_label('Email', exact=True).fill('priya@example.com')
    v.locator('#a-q0').focus(); v.keyboard.type('Rebuilt our onboarding around one screen.')
    shot(v, 'site-careers-apply-focus', el=v.locator('.apply'))
    ph = reader(b, phone=True); ph.goto(site); ph.wait_for_selector('.job-board')
    shot(ph, 'site-careers-phone')
    for role, name, stage, day in CANDIDATES:
        path = json.dumps(f'Candidates/{role}/{name}.md')
        text = json.dumps('---\nstage: %s\nrole: "[[%s]]"\napplied: %s\n---\n# %s\n' % (stage, role, day, name))
        p.evaluate(f"__hatch.state.vault.write({path}, {text})")
    p.wait_for_timeout(400)
    p.get_by_role('button', name='Open the board').click(); p.wait_for_selector('.h-board-card')
    p.evaluate("document.activeElement.blur()")
    shot(p, 'app-candidates-board')
    p.context.close()

    # -- Roadmap
    p, _ = account(b, 'Nora Lind')
    seed(p, ROADMAP)
    site = publish(p, 'Northwind', 'Roadmap', 'Roadmap', f'northwind-rm-{stamp}', before=lambda p: p.get_by_role('switch', name='Let visitors suggest ideas').click())
    for i in range(5):
        r = reader(b); r.goto(site); r.wait_for_selector('.roadmap')
        for item, n in VOTES.items():
            if i < n: r.locator('.rm-card', has_text=item).locator('.vote button').click(); r.wait_for_timeout(150)
        if i < 4: r.context.close()
    r.reload(); r.wait_for_selector('.roadmap'); r.wait_for_timeout(500)
    shot(r, 'site-roadmap', full=True)
    r.goto(site + 'posts/'); r.wait_for_selector('main')
    shot(r, 'site-changelog')
    r.goto(site + 'roadmap/contact/'); r.wait_for_selector('.site-form')
    r.get_by_label('Name').fill('Riley Shaw'); r.get_by_label('Work email').fill('riley@harbor.example')
    r.get_by_label('Company size').select_option(index=2); r.get_by_label('What are you looking for?').fill('Moving 30 people off spreadsheets before April.')
    shot(r, 'site-form', full=True)
    b.close()
print('done')
