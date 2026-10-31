// Starter data used by seed.js. Plain lists, kept apart so seed.js stays readable.

// One account per role, ready to use (mustChangePassword: false).
// The last one shows the "new employee" flow: they must choose a new password at first login.
export const starterAccounts = [
  { name: 'Ava Admin', email: 'admin@demo.com', password: 'Admin@123', role: 'admin', phone: '+1 555 0101' },
  { name: 'Max Manager', email: 'manager@demo.com', password: 'Manager@123', role: 'manager', phone: '+1 555 0102' },
  { name: 'Ella Employee', email: 'employee@demo.com', password: 'Employee@123', role: 'employee', phone: '+1 555 0103' },
  { name: 'Vic Viewer', email: 'viewer@demo.com', password: 'Viewer@123', role: 'viewer', phone: '' },
  { name: 'Nina Newhire', email: 'newhire@demo.com', password: 'Welcome@123', role: 'employee', phone: '', mustChangePassword: true },
]

// More staff, so the Users page has something to search, sort and page through.
// [name, role, joined how many months ago, last login how many days ago (null = never), active?]
export const extraStaff = [
  ['Oscar Owner', 'admin', 11, 2, true],
  ['Priya Patel', 'manager', 10, 1, true],
  ['Daniel Kim', 'manager', 8, 5, true],
  ['Sofia Rossi', 'manager', 3, 12, true],
  ['Liam Brown', 'employee', 11, 0, true],
  ['Emma Wilson', 'employee', 9, 3, true],
  ['Noah Garcia', 'employee', 7, 1, true],
  ['Olivia Martinez', 'employee', 6, 8, true],
  ['Lucas Silva', 'employee', 4, 2, true],
  ['Mia Chen', 'employee', 2, 6, true],
  ['Ethan Clark', 'employee', 9, 95, false],
  ['Chloe Nguyen', 'employee', 1, null, true],
  ['Aiden Lewis', 'viewer', 10, 20, true],
  ['Grace Hall', 'viewer', 8, 4, true],
  ['Henry Young', 'viewer', 7, null, true],
  ['Zoe King', 'viewer', 5, 30, true],
  ['Jack Wright', 'viewer', 5, 9, true],
  ['Lily Scott', 'viewer', 3, 2, true],
  ['Ryan Adams', 'viewer', 6, 140, false],
  ['Ruby Baker', 'viewer', 0, null, true],
]

// The catalogue: [name, sku, category, price in cents, starting stock, reorder level, active?]
// The starting stock is also a "full shelf": when a product runs low (stock <= reorder level), the shop
// orders enough to fill it back up. The stock you see after seeding is what's left after a year of
// orders, deliveries, breakages and shelf counts (seed.js replays it). Two products are archived.
export const products = [
  ['Wireless Mouse', 'WM-100', 'Accessories', 2499, 60, 15, true],
  ['Mechanical Keyboard', 'KB-200', 'Accessories', 8999, 30, 8, true],
  ['USB-C Hub (7-in-1)', 'HUB-7', 'Accessories', 3999, 40, 10, true],
  ['Aluminium Laptop Stand', 'LS-01', 'Accessories', 3450, 25, 6, true],
  ['Mouse Pad XL', 'MP-XL', 'Accessories', 1499, 80, 20, true],
  ['HD Webcam 1080p', 'CAM-1080', 'Accessories', 5900, 25, 6, true],
  ['Noise-Cancelling Headphones', 'HP-NC1', 'Audio', 19900, 20, 5, true],
  ['Bluetooth Speaker', 'SPK-BT2', 'Audio', 4999, 30, 8, true],
  ['Wired Earbuds', 'EB-W1', 'Audio', 1299, 100, 25, true],
  ['USB Microphone', 'MIC-USB', 'Audio', 7900, 20, 5, true],
  ['14" Laptop', 'LT-14', 'Computers', 89900, 12, 3, true],
  ['27" Monitor', 'MON-27', 'Computers', 27999, 15, 4, true],
  ['Mini PC', 'PC-MINI', 'Computers', 44900, 10, 3, true],
  ['10" Tablet', 'TAB-10', 'Computers', 32900, 15, 4, true],
  ['1 TB SSD', 'SSD-1TB', 'Storage', 7999, 40, 10, true],
  ['64 GB USB Drive', 'USB-64', 'Storage', 999, 120, 30, true],
  ['2 TB External Hard Drive', 'HDD-2TB', 'Storage', 6999, 30, 8, true],
  ['microSD Card 128 GB', 'SD-128', 'Storage', 1999, 80, 20, true],
  ['Wi-Fi 6 Router', 'RT-AX', 'Networking', 12900, 20, 5, true],
  ['Ethernet Cable 3 m', 'CBL-ETH3', 'Networking', 799, 150, 40, true],
  ['Mesh Wi-Fi Kit (3 pack)', 'MESH-3', 'Networking', 24900, 10, 3, true],
  ['LED Desk Lamp', 'LMP-LED', 'Office', 2999, 40, 10, true],
  ['Ergonomic Office Chair', 'CHR-ERGO', 'Office', 34900, 10, 3, true],
  ['Notebook Pack (5)', 'NB-PACK', 'Office', 1150, 100, 25, true],
  ['Whiteboard 90 cm', 'WB-90', 'Office', 6400, 15, 4, true],
  ['Old Wired Mouse', 'WM-OLD', 'Accessories', 999, 20, 5, false],
  ['3G USB Dongle', 'NET-3G', 'Networking', 2900, 15, 5, false],
]

// Who delivers each category (the note on a "received" stock movement: "Delivery from TechSupply")
export const suppliers = {
  Accessories: 'TechSupply',
  Audio: 'SoundWorks',
  Computers: 'CompuDirect',
  Storage: 'DataVault',
  Networking: 'NetLink',
  Office: 'OfficePro',
}

// Suppliers that are late: no delivery of this product has arrived for this many days, so it
// runs out of stock (and the Dashboard's "Running low" has something to show). SKU → days.
export const lateDeliveries = { 'PC-MINI': 30 }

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
]
export const lastNames = [
  'Smith', 'Johnson', 'Lee', 'Walker', 'Lopez', 'Hill', 'Green', 'Adams', 'Turner', 'Campbell', 'Parker', 'Evans',
  'Edwards', 'Collins', 'Stewart', 'Morris', 'Rogers', 'Reed', 'Cook', 'Morgan', 'Bell', 'Murphy', 'Bailey', 'Cooper',
]
