import fs from "fs";
import path from "path";
import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error("DATABASE_URL is not set. Run with: node --env-file=.env.local db/seed.ts");
  process.exit(1);
}

const pool = new Pool({ connectionString });

async function seed() {
  const client = await pool.connect();
  try {
    console.log("Connecting to PostgreSQL...");

    const migrationsDir = path.join(process.cwd(), "db", "migrations");
    const migrationFiles = fs
      .readdirSync(migrationsDir)
      .filter((file) => file.endsWith(".sql"))
      .sort();

    console.log("Resetting existing tables if needed...");
    await client.query(`
      DROP TABLE IF EXISTS payouts CASCADE;
      DROP TABLE IF EXISTS cases CASCADE;
      DROP TABLE IF EXISTS checkout_links CASCADE;
      DROP TABLE IF EXISTS products CASCADE;
      DROP TABLE IF EXISTS order_address_snapshots CASCADE;
      DROP TABLE IF EXISTS order_lines CASCADE;
      DROP TABLE IF EXISTS orders CASCADE;
      DROP TABLE IF EXISTS users CASCADE;
      DROP TABLE IF EXISTS stores CASCADE;
      DROP SEQUENCE IF EXISTS order_ref_seq;
    `);

    for (const file of migrationFiles) {
      const migrationPath = path.join(migrationsDir, file);
      const migrationSql = fs.readFileSync(migrationPath, "utf8");
      console.log(`Applying migration ${file}...`);
      await client.query(migrationSql);
    }
    console.log("Schema created successfully.");

    console.log("Seeding initial store, products, checkout links, and users...");
    const storeRes = await client.query<{ id: string }>(`
      INSERT INTO stores (name, slug)
      VALUES ('Kavindu Stores', 'kavindu-stores')
      RETURNING id;
    `);
    const storeId = storeRes.rows[0].id;

    const productsData = [
      {
        name: "Linen co-ord set",
        description: "Breathable everyday two-piece · tailored Sri Lankan linen",
        unitPriceMinor: 685000
      },
      {
        name: "Wireless earbuds",
        description: "Noise-isolating · USB-C charging case",
        unitPriceMinor: 1290000
      },
      {
        name: "Vitamin C serum",
        description: "30ml brightening serum · sealed glass dropper",
        unitPriceMinor: 435000
      }
    ];

    const productMap = new Map<string, string>();
    for (const product of productsData) {
      const res = await client.query<{ id: string }>(
        `
          INSERT INTO products (store_id, name, description, unit_price_minor)
          VALUES ($1, $2, $3, $4)
          RETURNING id;
        `,
        [storeId, product.name, product.description, product.unitPriceMinor]
      );
      productMap.set(product.name, res.rows[0].id);
    }

    const linksData = [
      {
        token: "demo",
        productName: "Wireless earbuds",
        unitPriceMinor: 1290000,
        deliveryFeeMinor: 25000,
        active: true,
        expiresAt: null as string | null
      },
      {
        token: "linen-coord",
        productName: "Linen co-ord set",
        unitPriceMinor: 685000,
        deliveryFeeMinor: 25000,
        active: true,
        expiresAt: null as string | null
      },
      {
        token: "vitamin-c",
        productName: "Vitamin C serum",
        unitPriceMinor: 435000,
        deliveryFeeMinor: 25000,
        active: true,
        expiresAt: null as string | null
      },
      {
        token: "expired-demo",
        productName: "Wireless earbuds",
        unitPriceMinor: 1290000,
        deliveryFeeMinor: 25000,
        active: true,
        expiresAt: "2025-01-01T00:00:00Z"
      }
    ];

    for (const link of linksData) {
      const productId = productMap.get(link.productName)!;
      await client.query(
        `
          INSERT INTO checkout_links (
            token,
            store_id,
            product_id,
            unit_price_minor,
            delivery_fee_minor,
            active,
            expires_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7);
        `,
        [
          link.token,
          storeId,
          productId,
          link.unitPriceMinor,
          link.deliveryFeeMinor,
          link.active,
          link.expiresAt
        ]
      );
    }

    const usersData = [
      { name: "Nadeesha Perera", phone: "+94 77 234 8891" },
      { name: "Dilan Fernando", phone: "+94 71 883 1204" },
      { name: "Mihiri Silva", phone: "+94 76 510 7720" },
      { name: "Ravindu Jayasuriya", phone: "+94 75 990 0218" },
      { name: "Tharushi Wijenayake", phone: "+94 72 110 3488" },
      { name: "Amani De Silva", phone: "+94 77 401 5529" }
    ];

    const userMap = new Map<string, string>();
    for (const u of usersData) {
      const res = await client.query<{ id: string }>(
        `
          INSERT INTO users (display_name, phone)
          VALUES ($1, $2)
          RETURNING id;
        `,
        [u.name, u.phone]
      );
      userMap.set(u.name, res.rows[0].id);
    }

    const ordersData = [
      {
        ref: "COD-1048",
        buyer: "Nadeesha Perera",
        phone: "+94 77 234 8891",
        item: "Linen co-ord set",
        quantity: 1,
        unitPriceMinor: 685000,
        totalMinor: 685000,
        state: "ATTEMPT_FAILED",
        courier: "Domex",
        waybill: "DX-804921",
        address: "No. 18, Flower Road, Colombo 05",
        city: "Colombo 05",
        district: "Colombo"
      },
      {
        ref: "COD-1047",
        buyer: "Dilan Fernando",
        phone: "+94 71 883 1204",
        item: "Wireless earbuds",
        quantity: 1,
        unitPriceMinor: 1290000,
        totalMinor: 1290000,
        state: "DELIVERED",
        courier: "Pronto",
        waybill: "PR-221809",
        address: "42 Galle Road, Dehiwala",
        city: "Dehiwala",
        district: "Colombo"
      },
      {
        ref: "COD-1046",
        buyer: "Mihiri Silva",
        phone: "+94 76 510 7720",
        item: "Vitamin C serum",
        quantity: 1,
        unitPriceMinor: 435000,
        totalMinor: 435000,
        state: "DISPATCHED",
        courier: "Domex",
        waybill: "DX-804905",
        address: "15 Temple Road, Kandy",
        city: "Kandy",
        district: "Kandy"
      },
      {
        ref: "COD-1045",
        buyer: "Ravindu Jayasuriya",
        phone: "+94 75 990 0218",
        item: "Smart home camera",
        quantity: 1,
        unitPriceMinor: 2190000,
        totalMinor: 2190000,
        state: "RETURNED",
        courier: "Pronto",
        waybill: "PR-221774",
        address: "88 Main Street, Negombo",
        city: "Negombo",
        district: "Gampaha"
      },
      {
        ref: "COD-1044",
        buyer: "Tharushi Wijenayake",
        phone: "+94 72 110 3488",
        item: "Canvas day bag",
        quantity: 1,
        unitPriceMinor: 790000,
        totalMinor: 790000,
        state: "APPROVED",
        courier: null as string | null,
        waybill: null as string | null,
        address: "24/B Station Road, Kurunegala",
        city: "Kurunegala",
        district: "Kurunegala"
      },
      {
        ref: "COD-1039",
        buyer: "Amani De Silva",
        phone: "+94 77 401 5529",
        item: "Ceramic pour-over kit",
        quantity: 1,
        unitPriceMinor: 840000,
        totalMinor: 840000,
        state: "DELIVERED",
        courier: "Pronto",
        waybill: "PR-221600",
        address: "7 Park Street, Colombo 02",
        city: "Colombo 02",
        district: "Colombo"
      }
    ];

    const orderIdByRef = new Map<string, string>();
    const orderIdByWaybill = new Map<string, string>();

    console.log("Seeding baseline orders, lines, and address snapshots...");
    for (const ord of ordersData) {
      const buyerId = userMap.get(ord.buyer)!;

      const ordRes = await client.query<{ id: string }>(
        `
          INSERT INTO orders (
            display_reference,
            store_id,
            buyer_id,
            currency,
            total_minor,
            state,
            courier,
            waybill,
            confirmed_at
          )
          VALUES ($1, $2, $3, 'LKR', $4, $5, $6, $7, NOW())
          RETURNING id;
        `,
        [ord.ref, storeId, buyerId, ord.totalMinor, ord.state, ord.courier, ord.waybill]
      );
      const orderId = ordRes.rows[0].id;
      orderIdByRef.set(ord.ref, orderId);
      if (ord.waybill) {
        orderIdByWaybill.set(ord.waybill, orderId);
      }

      await client.query(
        `
          INSERT INTO order_lines (order_id, item_name, quantity, unit_price_minor)
          VALUES ($1, $2, $3, $4);
        `,
        [orderId, ord.item, ord.quantity, ord.unitPriceMinor]
      );

      await client.query(
        `
          INSERT INTO order_address_snapshots (
            order_id,
            recipient_name,
            line1,
            city,
            district,
            phone
          )
          VALUES ($1, $2, $3, $4, $5, $6);
        `,
        [orderId, ord.buyer, ord.address, ord.city, ord.district, ord.phone]
      );
    }

    console.log("Seeding recovery cases...");
    const casesData = [
      {
        ref: "CASE-208",
        orderRef: "COD-1048",
        subject: "Recipient unavailable",
        state: "AWAITING_BUYER",
        category: "UNKNOWN",
        remark: "Customer was not available at the given address. Please contact before next attempt.",
        aiPrediction: "RECIPIENT_UNAVAILABLE",
        aiConfidence: 0.91,
        evidenceCount: 0
      },
      {
        ref: "CASE-207",
        orderRef: "COD-1045",
        subject: "Address issue",
        state: "REVIEW",
        category: "UNKNOWN",
        remark: "Address incomplete, caller says landmark is missing.",
        aiPrediction: "ADDRESS_ISSUE",
        aiConfidence: 0.78,
        evidenceCount: 2
      },
      {
        ref: "CASE-206",
        orderRef: "COD-1039",
        subject: "Package damaged",
        state: "APPEALED",
        category: "COURIER_RELATED",
        remark: "Parcel seal broken when customer received package.",
        aiPrediction: "PARCEL_CONDITION",
        aiConfidence: 0.88,
        evidenceCount: 3
      }
    ];

    for (const c of casesData) {
      await client.query(
        `
          INSERT INTO cases (
            display_reference,
            order_id,
            subject,
            state,
            category,
            remark,
            ai_prediction,
            ai_confidence,
            evidence_count
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);
        `,
        [
          c.ref,
          orderIdByRef.get(c.orderRef)!,
          c.subject,
          c.state,
          c.category,
          c.remark,
          c.aiPrediction,
          c.aiConfidence,
          c.evidenceCount
        ]
      );
    }

    console.log("Seeding payout reconciliation rows...");
    const payoutsData = [
      {
        ref: "ROW-91",
        waybill: "PR-221809",
        payoutRef: "PAYOUT-2026-11-14",
        grossMinor: 1290000,
        deductionMinor: 25000,
        netMinor: 1265000,
        expectedMinor: 1265000,
        status: "MATCHED"
      },
      {
        ref: "ROW-92",
        waybill: "DX-804921",
        payoutRef: "PAYOUT-2026-11-14",
        grossMinor: 685000,
        deductionMinor: 25000,
        netMinor: 660000,
        expectedMinor: 660000,
        status: "SHORT"
      },
      {
        ref: "ROW-93",
        waybill: "DX-804777",
        payoutRef: "PAYOUT-2026-11-14",
        grossMinor: 420000,
        deductionMinor: 25000,
        netMinor: 395000,
        expectedMinor: 0,
        status: "UNMATCHED"
      },
      {
        ref: "ROW-94",
        waybill: "PR-221774",
        payoutRef: "PAYOUT-2026-11-13",
        grossMinor: 2190000,
        deductionMinor: 45000,
        netMinor: 2145000,
        expectedMinor: 2145000,
        status: "DUPLICATE"
      }
    ];

    for (const p of payoutsData) {
      await client.query(
        `
          INSERT INTO payouts (
            display_reference,
            waybill,
            order_id,
            payout_ref,
            gross_minor,
            deduction_minor,
            net_minor,
            expected_minor,
            status
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);
        `,
        [
          p.ref,
          p.waybill,
          orderIdByWaybill.get(p.waybill) ?? null,
          p.payoutRef,
          p.grossMinor,
          p.deductionMinor,
          p.netMinor,
          p.expectedMinor,
          p.status
        ]
      );
    }

    console.log("Database seeded successfully.");
  } catch (error) {
    console.error("Migration/Seeding failed:", error);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

seed();
