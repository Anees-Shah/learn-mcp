// Writes db/migrations/0001_flat_sales.sql: a year of sales for a demo company, shaped the way a
// small distributor's spreadsheet usually is (one row per order line, customer and product
// details repeated on every row). The numbers are random but fixed by a seed, so every run
// writes the same file and the tests can rely on it.
//
// Run with: npm run neon:generate
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const COMPANY = "demo";

// A small seeded random number generator (mulberry32), so the data is the same every time.
let seed = 20260101;
function random(): number {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];

interface Product {
	name: string;
	category: string;
	price: number;
	sold: boolean;
}

// Prices in Pakistani rupees. Two products are new in the catalogue and have never been sold,
// so the spreadsheet has no row for them at all (its insert anomaly).
const PRODUCTS: Product[] = [
	{ name: "Black Tea 950g", category: "Beverages", price: 1650, sold: true },
	{ name: "Green Tea 30 bags", category: "Beverages", price: 420, sold: false },
	{ name: "Mineral Water 1.5L x6", category: "Beverages", price: 540, sold: true },
	{ name: "Mango Juice 1L x12", category: "Beverages", price: 3360, sold: true },
	{ name: "Basmati Rice 5kg", category: "Rice & Grains", price: 2450, sold: true },
	{ name: "Sella Rice 10kg", category: "Rice & Grains", price: 4300, sold: true },
	{ name: "Chakki Atta 10kg", category: "Rice & Grains", price: 1480, sold: true },
	{ name: "Cooking Oil 5L", category: "Oil & Ghee", price: 2950, sold: true },
	{ name: "Banaspati Ghee 1kg", category: "Oil & Ghee", price: 610, sold: true },
	{ name: "Canola Oil 3L", category: "Oil & Ghee", price: 2240, sold: true },
	{ name: "Sugar 5kg", category: "Pulses & Sugar", price: 780, sold: true },
	{ name: "Red Lentils 1kg", category: "Pulses & Sugar", price: 330, sold: true },
	{ name: "White Chickpeas 1kg", category: "Pulses & Sugar", price: 390, sold: false },
	{ name: "Detergent Powder 1kg", category: "Household", price: 560, sold: true },
	{ name: "Dishwash Bar x12", category: "Household", price: 720, sold: true },
	{ name: "Bath Soap x6", category: "Household", price: 850, sold: true },
];

// Cooking oil went up on 1 July: the same product sells at two prices during the year,
// which is why each order line keeps the price it was sold at.
const PRICE_RISE = { product: "Cooking Oil 5L", from: "2026-07-01", price: 3150 };

interface Customer {
	name: string;
	email: string;
	city: string;
	movedTo?: { city: string; from: string };
	lastOrder?: string;
}

const CUSTOMERS: Customer[] = [
	// Karim Traders moved from Multan to Lahore in July, but older rows still say Multan:
	// the spreadsheet now gives one customer two cities (its update anomaly).
	{ name: "Karim Traders", email: "orders@karimtraders.example", city: "Multan", movedTo: { city: "Lahore", from: "2026-07-15" } },
	{ name: "Noor General Store", email: "noor.store@example.com", city: "Karachi" },
	{ name: "Al-Madina Mart", email: "almadina.mart@example.com", city: "Lahore" },
	{ name: "Bismillah Kiryana", email: "bismillah.kiryana@example.com", city: "Faisalabad" },
	{ name: "City Cash & Carry", email: "buying@citycash.example", city: "Islamabad" },
	{ name: "Fresh Basket", email: "hello@freshbasket.example", city: "Karachi" },
	{ name: "Hamza Super Store", email: "hamza.super@example.com", city: "Rawalpindi" },
	{ name: "Iqbal Brothers", email: "iqbal.bros@example.com", city: "Gujranwala" },
	{ name: "Khyber Grocers", email: "orders@khybergrocers.example", city: "Peshawar" },
	{ name: "Lucky Mart", email: "lucky.mart@example.com", city: "Hyderabad" },
	{ name: "Madni Store", email: "madni.store@example.com", city: "Sialkot" },
	{ name: "Pak Wholesale Hub", email: "purchasing@pakwholesale.example", city: "Karachi" },
	{ name: "Quetta Daily Needs", email: "dailyneeds.qta@example.com", city: "Quetta" },
	{ name: "Rehman Provision", email: "rehman.provision@example.com", city: "Lahore" },
	{ name: "Saddar Departmental", email: "saddar.dept@example.com", city: "Rawalpindi" },
	{ name: "Shaheen Mini Mart", email: "shaheen.mart@example.com", city: "Multan" },
	{ name: "Tariq Kiryana", email: "tariq.kiryana@example.com", city: "Bahawalpur" },
	{ name: "Usman Traders", email: "usman.traders@example.com", city: "Sargodha" },
	// Stopped ordering in August: the "quiet customers" question should find it.
	{ name: "Valley Fresh Mart", email: "valleyfresh@example.com", city: "Abbottabad", lastOrder: "2026-08-20" },
	{ name: "Zam Zam Store", email: "zamzam.store@example.com", city: "Islamabad" },
];

const SOLD = PRODUCTS.filter((product) => product.sold);
const START = Date.UTC(2026, 0, 2);
const END = Date.UTC(2026, 11, 19);
const DAY = 86_400_000;

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

interface Line {
	product: Product;
	price: number;
	quantity: number;
}

const rows: string[] = [];
let orderNumber = 1000;
for (let day = START; day <= END; day += DAY) {
	// About one order a day, more on Mondays and none on most Fridays (shops restock early in the week).
	const weekday = new Date(day).getUTCDay();
	const orders = weekday === 1 ? 2 : weekday === 5 ? (random() < 0.2 ? 1 : 0) : random() < 0.85 ? 1 : 0;
	for (let n = 0; n < orders; n++) {
		const date = iso(day);
		const active = CUSTOMERS.filter((customer) => !customer.lastOrder || date <= customer.lastOrder);
		const customer = pick(active);
		const city = customer.movedTo && date >= customer.movedTo.from ? customer.movedTo.city : customer.city;
		const lines: Line[] = [];
		const count = 1 + Math.floor(random() * 3);
		for (const product of [...SOLD].sort(() => random() - 0.5).slice(0, count)) {
			const price = product.name === PRICE_RISE.product && date >= PRICE_RISE.from ? PRICE_RISE.price : product.price;
			lines.push({ product, price, quantity: 1 + Math.floor(random() * 12) });
		}
		orderNumber += 1;
		const order = `SO-${orderNumber}`;
		// Now and then someone typed two products into one row, separated by "; ".
		// This breaks first normal form (one value per cell), which step 0002 fixes.
		const groups: Line[][] = lines.length >= 2 && random() < 0.08 ? [lines.slice(0, 2), ...lines.slice(2).map((l) => [l])] : lines.map((l) => [l]);
		for (const group of groups) {
			const cell = (value: (line: Line) => string) => quote(group.map(value).join("; "));
			rows.push(
				`(${quote(COMPANY)}, ${quote(order)}, ${quote(date)}, ${quote(customer.name)}, ${quote(customer.email)}, ${quote(city)}, ` +
					`${cell((l) => l.product.name)}, ${cell((l) => l.product.category)}, ${cell((l) => l.price.toFixed(2))}, ${cell((l) => String(l.quantity))})`,
			);
		}
	}
}

const sql = `-- 0001: the flat spreadsheet, loaded as it is.
-- Written by scripts/generate-sales.ts (npm run neon:generate). Don't edit by hand.
--
-- One row per order line. The customer's name, email and city and the product's name,
-- category and price are repeated on every row. A few rows hold two products in one cell,
-- so unit_price and quantity are text here: the spreadsheet can't promise a single number.

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE staging.flat_sales (
	row_id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	org_id         text NOT NULL,
	order_no       text NOT NULL,
	order_date     date NOT NULL,
	customer_name  text NOT NULL,
	customer_email text NOT NULL,
	customer_city  text NOT NULL,
	product_name   text NOT NULL,
	category       text NOT NULL,
	unit_price     text NOT NULL,
	quantity       text NOT NULL
);

INSERT INTO staging.flat_sales
	(org_id, order_no, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity)
VALUES
${rows.join(",\n")};
`;

writeFileSync(join(import.meta.dirname, "../db/migrations/0001_flat_sales.sql"), sql);
console.log(`Wrote ${rows.length} rows for ${orderNumber - 1000} orders.`);
