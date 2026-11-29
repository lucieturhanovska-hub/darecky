# Dárečky 🎁

Rodinný seznam přání. Každý má svůj seznam, vidí seznamy ostatních a může u dárku kliknout
„Koupím to“ – sám pod svým jménem, anonymně, nebo se složit s ostatními. Kdo si dárek přeje,
nevidí, jestli ho někdo kupuje.

- **Stránka:** obyčejné HTML + JavaScript (`index.html`, `app.js`, `config.js`), hostované na GitHub Pages.
- **Data a přihlašování:** [Supabase](https://supabase.com) (zdarma).
- **Prototyp** bez databáze je ve složce `prototype/` (data jen v prohlížeči).

## Jak to funguje s přihlášením

- Správce (ty) zakládá členy rodiny: jméno + **dočasné heslo**, které předá osobně.
- Při prvním přihlášení si člen musí nastavit **vlastní heslo**. Pak ho zná jen on.
- Heslo jde kdykoliv změnit v „Můj profil“ (klik na jméno vpravo nahoře).
- Když někdo heslo zapomene, správce mu v „Můj profil → Správa rodiny“ nastaví nové dočasné.
- Na pozadí je přihlašovací jméno převedené na e-mail `jmeno@darecky.local` – žádné e-maily se
  neposílají a nikdo žádný e-mail zadávat nemusí.

---

## Nastavení krok za krokem

### 1. Založ projekt v Supabase

1. Jdi na <https://supabase.com> → **Start your project** → přihlas se (třeba přes GitHub).
2. **New project**: název `darecky`, vymysli heslo k databázi (ulož si ho do správce hesel,
   aplikace ho nepotřebuje), region **Central EU (Frankfurt)** → **Create new project**.
   Chvíli to trvá.

### 2. Vypni veřejnou registraci (důležité!)

**Authentication → Sign In / Providers** (v některých verzích **Authentication → Settings**):

- **Allow new users to sign up** → **vypnout**. Jinak by si účet mohl založit kdokoliv.
- Ve stejné sekci u **Email**: **Confirm email** → vypnout (žádné e-maily se neposílají).

### 3. Vytvoř databázi

**SQL Editor → New query** → vlož celý obsah souboru [`supabase/schema.sql`](supabase/schema.sql)
→ **Run**. Mělo by to skončit hláškou „Success“.

### 4. Založ sebe jako prvního člena a správce

1. **Authentication → Users → Add user → Create new user**
   - Email: `lucie@darecky.local`
   - Password: tvoje heslo
   - **Auto Confirm User** zaškrtnout → **Create user**
2. **SQL Editor → New query** → vlož a spusť:

   ```sql
   insert into public.profiles (id, username, name, color, is_admin, must_change_password)
   select id, 'lucie', 'Lucie', 'pink', true, false
   from auth.users where email = 'lucie@darecky.local';
   ```

Další členy už budeš přidávat přímo v aplikaci.

### 5. Nahraj funkci pro správu členů

**Edge Functions → Deploy a new function → Via Editor**:

- Název funkce: `admin-members` (přesně takhle)
- Smaž ukázkový kód, vlož obsah [`supabase/functions/admin-members/index.ts`](supabase/functions/admin-members/index.ts)
- **Deploy function**

### 6. Propoj stránku s databází

**Project Settings → API Keys** (nebo **Data API**): zkopíruj **Project URL** a klíč
**anon / publishable** a vlož je do [`config.js`](config.js). Tenhle klíč je veřejný a je to
v pořádku – data chrání pravidla v databázi. Klíč **service_role / secret** do `config.js`
nikdy nedávej.

### 7. Zveřejni na GitHub Pages

V repozitáři na GitHubu: **Settings → Pages → Build and deployment → Source: Deploy from a branch
→ Branch: `main`, složka `/ (root)` → Save**. Za minutu bude stránka na
`https://<uživatel>.github.io/<repozitář>/`. Ten odkaz pošli rodině.

---

## Jak jsou data chráněná

- Každý přihlášený člen vidí všechny seznamy, ale upravovat může jen svůj.
- Kdo co kupuje, nejde z databáze přečíst přímo – jen přes funkci `get_claims()`, která
  **nikdy neukáže rezervace u tvých vlastních přání** a u anonymních rezervací skryje, kdo kupuje.
- Členy zakládat a resetovat hesla může jen správce (`is_admin`), přes edge funkci.
- Na přihlašovací obrazovce jsou vidět křestní jména členů (aby šlo kliknout na svoje jméno).
  Vidí je každý, kdo zná adresu stránky.

## Vydání nové verze

Při každé změně `app.js` nebo `config.js` změň v `index.html` číslo za `?v=` (třeba na zkratku
posledního commitu). Prohlížeče si pak nový kód načtou hned a nepoužijí starý z paměti.
