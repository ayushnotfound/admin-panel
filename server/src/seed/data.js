// Starter data used by seed.js. Plain lists, kept apart so seed.js stays readable.

// One account per role, ready to use (mustChangePassword: false).
// Nina shows the "new employee" flow: she must choose a new password at first login.
//
// Vic is the odd one out and is meant to be: he is a `viewer`, the role removed in Phase 18,
// seeded in the state the migration leaves such accounts in — kept, deactivated, and unable
// to log in. He is here so the demo SHOWS what happened to those accounts instead of just
// claiming it: he appears in the Users list with his old role, his name is still on the
// history he was part of, and nothing in the app will hand that role out again.
export const starterAccounts = [
  { name: 'Ava Admin', email: 'admin@demo.com', password: 'Admin@123', role: 'admin', phone: '+1 555 0101' },
  { name: 'Max Manager', email: 'manager@demo.com', password: 'Manager@123', role: 'manager', phone: '+1 555 0102' },
  { name: 'Ella Employee', email: 'employee@demo.com', password: 'Employee@123', role: 'employee', phone: '+1 555 0103' },
  { name: 'Vic Viewer', email: 'viewer@demo.com', password: 'Viewer@123', role: 'viewer', phone: '', isActive: false },
  { name: 'Nina Newhire', email: 'newhire@demo.com', password: 'Welcome@123', role: 'employee', phone: '', mustChangePassword: true },
]

// More staff, so the Users page has something to search, sort and page through. These were
// viewers until Phase 18 removed that role; they are employees now, which is also roughly the
// headcount the manager/employee teams need.
//
// THREE managers (Max from the starter accounts, plus Priya and Daniel) and nineteen
// employees — Phase 19 wants 5–7 people per team, and seed.js shares them out 7/6/6 in a
// fixed order so a test can say "Ella reports to Max" and mean it. Sofia used to be a fourth
// manager; she is an employee now so the count comes out right.
// [name, role, joined how many months ago, last login how many days ago (null = never), active?]
export const extraStaff = [
  ['Oscar Owner', 'admin', 11, 2, true],
  ['Priya Patel', 'manager', 10, 1, true],
  ['Daniel Kim', 'manager', 8, 5, true],
  ['Sofia Rossi', 'employee', 3, 12, true],
  ['Liam Brown', 'employee', 11, 0, true],
  ['Emma Wilson', 'employee', 9, 3, true],
  ['Noah Garcia', 'employee', 7, 1, true],
  ['Olivia Martinez', 'employee', 6, 8, true],
  ['Lucas Silva', 'employee', 4, 2, true],
  ['Mia Chen', 'employee', 2, 6, true],
  ['Ethan Clark', 'employee', 9, 95, false],
  ['Chloe Nguyen', 'employee', 1, null, true],
  ['Aiden Lewis', 'employee', 10, 20, true],
  ['Grace Hall', 'employee', 8, 4, true],
  ['Henry Young', 'employee', 7, null, true],
  ['Zoe King', 'employee', 5, 30, true],
  ['Jack Wright', 'employee', 5, 9, true],
  ['Lily Scott', 'employee', 3, 2, true],
  ['Ryan Adams', 'employee', 6, 140, false],
  ['Ruby Baker', 'employee', 0, null, true],
]

// The catalogue: [name, sku, category, price in cents, starting stock, reorder level, active?]
// The starting stock is also a "full shelf": when a product runs low (stock <= reorder level), the shop
// orders enough to fill it back up. The stock you see after seeding is what's left after a year of
// orders, deliveries, breakages and shelf counts (seed.js replays it). Three products are archived.
//
// The shelves are sized for the order volume below (~200 orders a month by now): a cheap accessory
// that sells 50 a month needs a shelf of 150 and a reorder level of 40, or it would spend half the
// year out of stock and quietly drop out of every report. Two SKUs are kept empty on purpose —
// see `lateDeliveries`.
export const products = [
  // ----- Accessories: the things people add to a basket at the till -----
  ['Wireless Mouse', 'WM-100', 'Accessories', 2499, 150, 40, true],
  ['Mechanical Keyboard', 'KB-200', 'Accessories', 8999, 80, 20, true],
  ['USB-C Hub (7-in-1)', 'HUB-7', 'Accessories', 3999, 100, 25, true],
  ['Aluminium Laptop Stand', 'LS-01', 'Accessories', 3450, 60, 15, true],
  ['Mouse Pad XL', 'MP-XL', 'Accessories', 1499, 200, 50, true],
  ['HD Webcam 1080p', 'CAM-1080', 'Accessories', 5900, 60, 15, true],
  ['Wireless Keyboard & Mouse Set', 'KM-SET', 'Accessories', 4999, 70, 18, true],
  ['Laptop Sleeve 14"', 'SLV-14', 'Accessories', 1999, 90, 25, true],
  ['USB-C Docking Station', 'DOCK-PRO', 'Accessories', 13900, 35, 8, true],
  ['Adjustable Phone Stand', 'PH-STD', 'Accessories', 1299, 150, 40, true],
  ['Screen Cleaning Kit', 'CLN-KIT', 'Accessories', 899, 180, 45, true],
  ['Gel Wrist Rest', 'WR-GEL', 'Accessories', 1199, 120, 30, true],

  // ----- Audio -----
  ['Noise-Cancelling Headphones', 'HP-NC1', 'Audio', 19900, 50, 12, true],
  ['Bluetooth Speaker', 'SPK-BT2', 'Audio', 4999, 80, 20, true],
  ['Wired Earbuds', 'EB-W1', 'Audio', 1299, 250, 60, true],
  ['USB Microphone', 'MIC-USB', 'Audio', 7900, 50, 12, true],
  ['True Wireless Earbuds', 'EB-TW2', 'Audio', 8900, 70, 18, true],
  ['Waterproof Portable Speaker', 'SPK-WP', 'Audio', 6500, 45, 12, true],
  ['Studio Headphones', 'HP-ST3', 'Audio', 11900, 30, 8, true],
  ['Microphone Boom Arm', 'MIC-ARM', 'Audio', 3200, 50, 12, true],

  // ----- Computers: few sold, but they carry the revenue -----
  ['14" Laptop', 'LT-14', 'Computers', 89900, 30, 8, true],
  ['16" Laptop (Pro)', 'LT-16', 'Computers', 129900, 18, 5, true],
  ['Chromebook 11"', 'CB-11', 'Computers', 24900, 25, 6, true],
  ['27" Monitor', 'MON-27', 'Computers', 27999, 40, 10, true],
  ['24" Monitor', 'MON-24', 'Computers', 17900, 45, 12, true],
  ['Ultrawide 34" Monitor', 'MON-34', 'Computers', 59900, 15, 4, true],
  ['Mini PC', 'PC-MINI', 'Computers', 44900, 25, 6, true],
  ['Mini PC (16 GB)', 'PC-MINI16', 'Computers', 59900, 15, 4, true],
  ['10" Tablet', 'TAB-10', 'Computers', 32900, 35, 9, true],
  ['Graphics Tablet (medium)', 'GT-MED', 'Computers', 14900, 25, 6, true],

  // ----- Storage -----
  ['1 TB SSD', 'SSD-1TB', 'Storage', 7999, 100, 25, true],
  ['2 TB NVMe SSD', 'SSD-2TB', 'Storage', 14900, 50, 12, true],
  ['64 GB USB Drive', 'USB-64', 'Storage', 999, 300, 75, true],
  ['256 GB USB Drive', 'USB-256', 'Storage', 2999, 150, 40, true],
  ['2 TB External Hard Drive', 'HDD-2TB', 'Storage', 6999, 80, 20, true],
  ['4 TB External Hard Drive', 'HDD-4TB', 'Storage', 11900, 40, 10, true],
  ['microSD Card 128 GB', 'SD-128', 'Storage', 1999, 200, 50, true],
  ['microSD Card 512 GB', 'SD-512', 'Storage', 5900, 90, 25, true],
  ['NAS Enclosure (2 bay)', 'NAS-2', 'Storage', 24900, 12, 3, true],

  // ----- Networking -----
  ['Wi-Fi 6 Router', 'RT-AX', 'Networking', 12900, 45, 12, true],
  ['Mesh Wi-Fi Kit (3 pack)', 'MESH-3', 'Networking', 24900, 25, 6, true],
  ['8-Port Gigabit Switch', 'SW-8', 'Networking', 3900, 60, 15, true],
  ['Powerline Adapter Kit', 'PLC-2', 'Networking', 5900, 40, 10, true],
  ['USB Wi-Fi Adapter', 'WIFI-USB', 'Networking', 1899, 120, 30, true],
  ['Ethernet Cable 3 m', 'CBL-ETH3', 'Networking', 799, 400, 100, true],
  ['Ethernet Cable 10 m', 'CBL-ETH10', 'Networking', 1399, 200, 50, true],

  // ----- Office -----
  ['LED Desk Lamp', 'LMP-LED', 'Office', 2999, 90, 25, true],
  ['Ergonomic Office Chair', 'CHR-ERGO', 'Office', 34900, 25, 6, true],
  ['Standing Desk Converter', 'SDC-01', 'Office', 18900, 15, 4, true],
  ['Single Monitor Arm', 'ARM-1', 'Office', 7900, 45, 12, true],
  ['Felt Desk Mat', 'MAT-FELT', 'Office', 2499, 120, 30, true],
  ['Notebook Pack (5)', 'NB-PACK', 'Office', 1150, 250, 60, true],
  ['Whiteboard 90 cm', 'WB-90', 'Office', 6400, 35, 9, true],
  ['Paper Shredder', 'SHR-P4', 'Office', 8900, 20, 5, true],
  ['Label Printer', 'LBL-PRN', 'Office', 9900, 25, 6, true],

  // ----- Power: the aisle by the door -----
  ['65 W USB-C Charger', 'CHG-65', 'Power', 2999, 150, 40, true],
  ['Universal Laptop Charger 90 W', 'CHG-90U', 'Power', 3900, 60, 15, true],
  ['Power Bank 20 000 mAh', 'PWR-20K', 'Power', 4500, 90, 25, true],
  ['Surge-Protected Power Strip (6)', 'PS-6', 'Power', 2200, 120, 30, true],

  // ----- Archived: still on old orders, never sold again -----
  ['Old Wired Mouse', 'WM-OLD', 'Accessories', 999, 20, 5, false],
  ['3G USB Dongle', 'NET-3G', 'Networking', 2900, 15, 5, false],
  ['External DVD Writer', 'DVD-EXT', 'Computers', 3400, 10, 3, false],
]

// Who delivers each category (the note on a "received" stock movement: "Delivery from TechSupply")
export const suppliers = {
  Accessories: 'TechSupply',
  Audio: 'SoundWorks',
  Computers: 'CompuDirect',
  Storage: 'DataVault',
  Networking: 'NetLink',
  Office: 'OfficePro',
  Power: 'VoltLine',
}

// Suppliers that are late: no delivery of this product has arrived for this many days, so it
// runs out of stock (and the Dashboard's "Running low" has something to show). SKU → days.
export const lateDeliveries = { 'PC-MINI': 90, 'MON-34': 60 }

// The shop's own details, printed on invoices (models/Setting.js)
export const storeSettings = {
  storeName: 'Bright Electronics',
  // Several lines, the way a shop would print it on an invoice
  storeAddress: '14 Fairfax Street\nBristol BS1 3DB\nUnited Kingdom',
  storeEmail: 'hello@bright-electronics.test',
  storePhone: '+44 117 496 0100',
  invoiceFooter: 'Thanks for shopping with us! Returns accepted within 30 days with this invoice.',
  // 20% VAT, in basis points (2000 = 20.00%) — see models/Setting.js for why whole numbers
  taxRateBasisPoints: 2000,
  taxLabel: 'VAT',
}

// Discount codes (Phase 17). `value` is basis points for 'percent' (1000 = 10%) and cents for
// 'fixed'. [code, description, type, value, minimum order in cents, max uses, active?, months ago it started]
export const discounts = [
  ['WELCOME10', '10% off a first order', 'percent', 1000, 0, 0, true, 11],
  ['SAVE5', '$5 off orders over $50', 'fixed', 500, 5000, 0, true, 8],
  ['BIGSPEND', '15% off orders over $200', 'percent', 1500, 20000, 0, true, 5],
  ['FREESHIP', '$8 off, as good as free delivery', 'fixed', 800, 2500, 0, true, 3],
  // One that has run out, and one from a campaign that is over — so the list shows both states
  ['FIRST50', '20% off, first 50 customers', 'percent', 2000, 0, 50, true, 10],
  ['SUMMER24', '25% off the summer sale', 'percent', 2500, 0, 0, false, 14],
]

// Delivery companies, and the letters their tracking numbers start with
// ("FastPost" → "FP44218003"), so the number on an order matches its carrier
export const carriers = { FastPost: 'FP', 'Royal Parcel': 'RP', CityCourier: 'CC', EuroShip: 'ES' }

// Streets and towns for made-up shipping addresses
export const streets = [
  'Fairfax Street', 'Park Row', 'Victoria Road', 'Mill Lane', 'High Street', 'Queen Square',
  'Albert Road', 'Church Walk', 'Station Approach', 'Elm Grove', 'Baker Street', 'Canal Way',
]
export const towns = [
  ['Bristol', 'BS1'], ['Bath', 'BA1'], ['Exeter', 'EX1'], ['Cardiff', 'CF10'],
  ['Oxford', 'OX1'], ['Reading', 'RG1'], ['Swindon', 'SN1'], ['Gloucester', 'GL1'],
]

// Why something came back, and the note a colleague writes with it (Phase 15).
// Damaged goods can't be sold again, so those returns don't go back on the shelf.
export const returnReasons = [
  ['not_needed', 'Customer changed their mind', true],
  ['not_needed', 'Bought two by mistake', true],
  ['wrong_item', 'Wrong colour ordered', true],
  ['wrong_item', 'Customer wanted the larger model', true],
  ['damaged', 'Arrived with a cracked case', false],
  ['damaged', 'Screen faulty out of the box', false],
  ['other', 'Duplicate order', true],
]

// Notes a colleague might leave on an order
export const orderNotes = [
  'Ring the bell twice — doorbell is quiet',
  'Leave with the neighbour at number 14 if out',
  'Gift wrap requested',
  'Customer called to ask about delivery',
  'Business address — closed at weekends',
  'Fragile: packed with extra padding',
]

// For made-up customers
export const firstNames = [
  'James', 'Sarah', 'Michael', 'Laura', 'David', 'Anna', 'Robert', 'Julia', 'Daniel', 'Emily', 'Thomas', 'Hannah',
  'Carlos', 'Fatima', 'Kenji', 'Amara', 'Ivan', 'Leila', 'Omar', 'Sophie', 'Ravi', 'Elena', 'Tom', 'Nora',
  'Grace', 'Noah', 'Aisha', 'Felix', 'Marta', 'Samir', 'Chloe', 'Hugo', 'Ines', 'Jonas', 'Mei', 'Oscar',
]
export const lastNames = [
  'Smith', 'Johnson', 'Lee', 'Walker', 'Lopez', 'Hill', 'Green', 'Adams', 'Turner', 'Campbell', 'Parker', 'Evans',
  'Edwards', 'Collins', 'Stewart', 'Morris', 'Rogers', 'Reed', 'Cook', 'Morgan', 'Bell', 'Murphy', 'Bailey', 'Cooper',
  'Shaw', 'Byrne', 'Nowak', 'Okafor', 'Novak', 'Haddad', 'Fischer', 'Silva', 'Dubois', 'Keller', 'Rossi', 'Moreau',
]

// ----- Customer records and leads (Phase 20) -----

// Notes a colleague might write on a customer's record. Unlike an order note, these are about
// the PERSON rather than one parcel, which is exactly why they need a record to live on.
export const customerNotes = [
  'Prefers a call before delivery',
  'Collects from the shop, never has it posted',
  'Asks for a VAT receipt every time',
  'Buys for the school IT room',
  'Deliver to the back entrance',
  'Works nights — no calls before noon',
  'Pays by bank transfer at the end of the month',
  'Happy to wait for stock rather than pay more',
]

// Turns a surname into a plausible little business ("Reed" → "Reed Joinery")
export const companySuffixes = [
  'Joinery', 'Dental Practice', 'Studio', 'Garage', 'Cafe', 'Lettings', 'Plumbing', 'Design', 'Tutoring', 'Clinic',
]

// LEADS: people the shop has spoken to who haven't bought anything yet. They exist only as a
// record, which is the whole point of having records — a pile of receipts can't hold somebody
// who has never been to the till.
// [name, email, phone, company, source, note, daysAgo]
export const leads = [
  ['Priya Raman', 'priya.raman@example.com', '+44 7700 445566', 'Raman Lettings', 'referral', 'Wants 6 laptops for the office — waiting on her budget', 3],
  ['Gareth Pryce', 'gareth.pryce@example.com', '+44 7700 118240', '', 'website', 'Filled in the contact form about bulk monitor prices', 5],
  ['Sofia Marin', 'sofia.marin@example.com', '', 'Marin Design', 'referral', 'Sent over by Elena Lopez', 8],
  ['Dev Patel', 'dev.patel@example.com', '+44 7700 902113', 'Patel Tutoring', 'phone', 'Rang about 12 keyboards for a classroom, call back in two weeks', 12],
  ['Hannah Doyle', 'hannah.doyle@example.com', '+44 7700 553081', '', 'walk_in', 'Came in to compare the mini PCs, taking it home to think about', 17],
  ['Marcus Obi', 'marcus.obi@example.com', '', 'Obi Garage', 'website', 'Asked whether we fit the parts as well as sell them', 23],
  ['Yuki Tanaka', 'yuki.tanaka@example.com', '+44 7700 667412', '', 'referral', 'Friend of a regular — wants a webcam that works on Linux', 31],
  ['Claire Bennett', 'claire.bennett@example.com', '+44 7700 330199', 'Bennett Clinic', 'phone', 'Needs two printers before the end of the quarter', 44],
  ['Tomasz Nowak', 'tomasz.nowak@example.com', '+44 7700 771244', 'Nowak Plumbing', 'walk_in', 'Wants a rugged tablet for the vans — showing him the 10" next week', 6],
  ['Amina Haddad', 'amina.haddad@example.com', '', '', 'website', 'Asked about student discount on the Chromebook', 9],
  ['Felix Keller', 'felix.keller@example.com', '+44 7700 884517', 'Keller Studio', 'referral', 'Sent by Marin Design — needs two ultrawide monitors', 14],
  ['Grace Okafor', 'grace.okafor@example.com', '+44 7700 229630', 'Okafor Tutoring', 'phone', 'Twelve headsets for an online class, deciding between two models', 27],
]
