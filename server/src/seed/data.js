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

// The catalogue: [name, sku, category, price in cents, stock, active?]
// A few have very little stock (for the "Running low" card), two are archived.
export const products = [
  ['Wireless Mouse', 'WM-100', 'Accessories', 2499, 140, true],
  ['Mechanical Keyboard', 'KB-200', 'Accessories', 8999, 45, true],
  ['USB-C Hub (7-in-1)', 'HUB-7', 'Accessories', 3999, 80, true],
  ['Aluminium Laptop Stand', 'LS-01', 'Accessories', 3450, 3, true],
  ['Mouse Pad XL', 'MP-XL', 'Accessories', 1499, 200, true],
  ['HD Webcam 1080p', 'CAM-1080', 'Accessories', 5900, 25, true],
  ['Noise-Cancelling Headphones', 'HP-NC1', 'Audio', 19900, 18, true],
  ['Bluetooth Speaker', 'SPK-BT2', 'Audio', 4999, 60, true],
  ['Wired Earbuds', 'EB-W1', 'Audio', 1299, 300, true],
  ['USB Microphone', 'MIC-USB', 'Audio', 7900, 4, true],
  ['14" Laptop', 'LT-14', 'Computers', 89900, 12, true],
  ['27" Monitor', 'MON-27', 'Computers', 27999, 20, true],
  ['Mini PC', 'PC-MINI', 'Computers', 44900, 0, true],
  ['10" Tablet', 'TAB-10', 'Computers', 32900, 15, true],
  ['1 TB SSD', 'SSD-1TB', 'Storage', 7999, 70, true],
  ['64 GB USB Drive', 'USB-64', 'Storage', 999, 400, true],
  ['2 TB External Hard Drive', 'HDD-2TB', 'Storage', 6999, 35, true],
  ['microSD Card 128 GB', 'SD-128', 'Storage', 1999, 150, true],
  ['Wi-Fi 6 Router', 'RT-AX', 'Networking', 12900, 22, true],
  ['Ethernet Cable 3 m', 'CBL-ETH3', 'Networking', 799, 500, true],
  ['Mesh Wi-Fi Kit (3 pack)', 'MESH-3', 'Networking', 24900, 2, true],
  ['LED Desk Lamp', 'LMP-LED', 'Office', 2999, 55, true],
  ['Ergonomic Office Chair', 'CHR-ERGO', 'Office', 34900, 8, true],
  ['Notebook Pack (5)', 'NB-PACK', 'Office', 1150, 250, true],
  ['Whiteboard 90 cm', 'WB-90', 'Office', 6400, 14, true],
  ['Old Wired Mouse', 'WM-OLD', 'Accessories', 999, 0, false],
  ['3G USB Dongle', 'NET-3G', 'Networking', 2900, 5, false],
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
