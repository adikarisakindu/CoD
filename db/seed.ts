import crypto from "crypto";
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
      DROP TABLE IF EXISTS payout_events CASCADE;
      DROP TABLE IF EXISTS order_events CASCADE;
      DROP TABLE IF EXISTS schema_migrations CASCADE;
      DROP TABLE IF EXISTS notifications CASCADE;
      DROP TABLE IF EXISTS review_events CASCADE;
      DROP TABLE IF EXISTS review_appeals CASCADE;
      DROP TABLE IF EXISTS review_reports CASCADE;
      DROP TABLE IF EXISTS reviews CASCADE;
      DROP TABLE IF EXISTS complaint_events CASCADE;
      DROP TABLE IF EXISTS complaint_appeals CASCADE;
      DROP TABLE IF EXISTS complaint_evidence CASCADE;
      DROP TABLE IF EXISTS complaint_messages CASCADE;
      DROP TABLE IF EXISTS order_requests CASCADE;
      DROP TABLE IF EXISTS store_members CASCADE;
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
      DROP SEQUENCE IF EXISTS case_ref_seq;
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

    // Merchant and finance identities are bound to this store so every API can
    // scope reads and writes to an authorised store instead of trusting the UI.
    for (const [userRef, memberRole] of [
      ["demo-owner", "owner"],
      ["demo-finance", "staff"]
    ] as const) {
      await client.query(
        "INSERT INTO store_members (store_id, user_ref, role) VALUES ($1, $2, $3)",
        [storeId, userRef, memberRole]
      );
    }

    const productsData = [
      {
        name: "Linen co-ord set",
        description: "Breathable everyday two-piece · tailored Sri Lankan linen",
        unitPriceMinor: 685000,
        sku: "KS-LINEN-01",
        stock: 24,
        imageUrl: null as string | null
      },
      {
        name: "Wireless earbuds",
        description: "Noise-isolating · USB-C charging case",
        unitPriceMinor: 1290000,
        sku: "KS-AUDIO-02",
        stock: 12,
        imageUrl: null as string | null
      },
      {
        name: "Vitamin C serum",
        description: "30ml brightening serum · sealed glass dropper",
        unitPriceMinor: 435000,
        sku: "KS-CARE-03",
        stock: 40,
        imageUrl: null as string | null
      }
    ];

    const productMap = new Map<string, string>();
    const productSkuMap = new Map<string, string>();
    for (const product of productsData) {
      const res = await client.query<{ id: string }>(
        `
          INSERT INTO products (store_id, name, description, unit_price_minor, sku, stock_quantity, image_url)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          RETURNING id;
        `,
        [
          storeId,
          product.name,
          product.description,
          product.unitPriceMinor,
          product.sku,
          product.stock,
          product.imageUrl
        ]
      );
      productMap.set(product.name, res.rows[0].id);
      productSkuMap.set(product.name, product.sku);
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
            expires_at,
            quantity,
            customer_label
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, 1, NULL);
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
      { name: "Nadeesha Perera", phone: "+94 77 234 8891", externalRef: "demo-buyer" },
      { name: "Dilan Fernando", phone: "+94 71 883 1204", externalRef: null },
      { name: "Mihiri Silva", phone: "+94 76 510 7720", externalRef: null },
      { name: "Ravindu Jayasuriya", phone: "+94 75 990 0218", externalRef: null },
      { name: "Tharushi Wijenayake", phone: "+94 72 110 3488", externalRef: null },
      { name: "Amani De Silva", phone: "+94 77 401 5529", externalRef: null }
    ];

    const userMap = new Map<string, string>();
    for (const u of usersData) {
      const res = await client.query<{ id: string }>(
        `
          INSERT INTO users (display_name, phone, external_ref)
          VALUES ($1, $2, $3)
          RETURNING id;
        `,
        [u.name, u.phone, u.externalRef]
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
        ref: "COD-1042",
        buyer: "Nadeesha Perera",
        phone: "+94 77 234 8891",
        item: "Wireless earbuds",
        quantity: 1,
        unitPriceMinor: 1290000,
        totalMinor: 1290000,
        state: "DELIVERED",
        courier: "Pronto",
        waybill: "PR-221950",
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
        state: "CONFIRMED",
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
      },
      {
        ref: "COD-1043",
        buyer: "Ravindu Jayasuriya",
        phone: "+94 75 990 0218",
        item: "Air fryer",
        quantity: 1,
        unitPriceMinor: 2190000,
        totalMinor: 2190000,
        state: "DELIVERED",
        courier: "Pronto",
        waybill: "PR-221690",
        address: "88 Main Street, Negombo",
        city: "Negombo",
        district: "Gampaha"
      }
    ];

    const orderIdByRef = new Map<string, string>();
    const orderIdByWaybill = new Map<string, string>();

    console.log("Seeding baseline orders, lines, and address snapshots...");
    for (const ord of ordersData) {
      const buyerId = userMap.get(ord.buyer)!;
      const dispatched = !["CONFIRMED", "APPROVED"].includes(ord.state);
      const inventoryState = ord.state === "RETURNED"
        ? "RETURNED"
        : dispatched
          ? "DISPATCHED"
          : "NONE";
      const paymentState = ["DELIVERED", "RETURNED"].includes(ord.state) ? "COLLECTED" : "PENDING";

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
            confirmed_at,
            payment_state,
            inventory_state,
            dispatched_at,
            delivered_at,
            returned_at
          )
          VALUES (
            $1, $2, $3, 'LKR', $4, $5, $6, $7, NOW() - interval '6 days',
            $8, $9,
            CASE WHEN $10 THEN NOW() - interval '4 days' ELSE NULL END,
            CASE WHEN $11 THEN NOW() - interval '1 day' ELSE NULL END,
            CASE WHEN $12 THEN NOW() - interval '2 days' ELSE NULL END
          )
          RETURNING id;
        `,
        [
          ord.ref,
          storeId,
          buyerId,
          ord.totalMinor,
          ord.state,
          ord.courier,
          ord.waybill,
          paymentState,
          inventoryState,
          dispatched,
          ord.state === "DELIVERED",
          ord.state === "RETURNED"
        ]
      );
      const orderId = ordRes.rows[0].id;
      orderIdByRef.set(ord.ref, orderId);
      if (ord.waybill) {
        orderIdByWaybill.set(ord.waybill, orderId);
      }

      // The snapshot keeps the product identity and SKU that were sold, while
      // item_name and unit_price_minor stay frozen even if the product changes.
      await client.query(
        `
          INSERT INTO order_lines (order_id, item_name, quantity, unit_price_minor, product_id, sku)
          VALUES ($1, $2, $3, $4, $5, $6);
        `,
        [
          orderId,
          ord.item,
          ord.quantity,
          ord.unitPriceMinor,
          productMap.get(ord.item) ?? null,
          productSkuMap.get(ord.item) ?? null
        ]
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

      // A short but complete audit trail so the timeline view has real history.
      const eventStates: string[] = ["CONFIRMED"];
      if (ord.state !== "CONFIRMED") eventStates.push("APPROVED");
      if (["DISPATCHED", "ATTEMPT_FAILED", "DELIVERED", "RETURNED"].includes(ord.state)) {
        eventStates.push("DISPATCHED");
      }
      if (ord.state === "ATTEMPT_FAILED") eventStates.push("ATTEMPT_FAILED");
      if (ord.state === "DELIVERED") {
        eventStates.push("IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED");
      }
      if (ord.state === "RETURNED") {
        eventStates.push("IN_TRANSIT", "RETURN_REQUESTED", "RETURN_IN_TRANSIT", "RETURNED");
      }

      let hourOffset = 0;
      for (const eventState of eventStates) {
        hourOffset += 8;
        await client.query(
          `
            INSERT INTO order_events (
              order_id, event_type, actor_role, actor_ref, from_state, to_state, metadata, created_at
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW() - interval '6 days' + ($8 || ' hours')::interval)
          `,
          [
            orderId,
            eventState === "CONFIRMED" ? "order.confirmed" : `order.${eventState.toLowerCase()}`,
            eventState === "CONFIRMED" ? "system" : "merchant",
            eventState === "CONFIRMED" ? "storefront" : "demo-owner",
            null,
            eventState,
            JSON.stringify(
              eventState === "DISPATCHED"
                ? { courier: ord.courier, waybill: ord.waybill, manual: true }
                : {}
            ),
            String(hourOffset)
          ]
        );
      }
    }

    console.log("Seeding complaints with conversation, evidence and audit trails...");
    const casesData = [
      {
        ref: "CASE-208",
        orderRef: "COD-1048",
        subject: "Recipient unavailable",
        state: "OPEN",
        reporterRole: "buyer",
        reporterRef: "demo-buyer",
        complaintCategory: "ADDRESS_PROBLEM",
        desiredOutcome: "RETRY_DELIVERY",
        severity: "MEDIUM",
        responsibility: null as string | null,
        resolutionSummary: null as string | null,
        remark:
          "The courier marked the parcel as attempted while I was at home all day. The flat number is on the gate and the phone was reachable.",
        createdDaysAgo: 1,
        activityDaysAgo: 1,
        decidedDaysAgo: null as number | null
      },
      {
        ref: "CASE-207",
        orderRef: "COD-1045",
        subject: "Address issue",
        state: "IN_REVIEW",
        reporterRole: "buyer",
        reporterRef: userMap.get("Ravindu Jayasuriya")!,
        complaintCategory: "ADDRESS_PROBLEM",
        desiredOutcome: "REFUND",
        severity: "HIGH",
        responsibility: null as string | null,
        resolutionSummary: null as string | null,
        remark:
          "The landmark on the saved address was missing and the courier returned the parcel without calling. I want the delivery fee refunded.",
        createdDaysAgo: 3,
        activityDaysAgo: 2,
        decidedDaysAgo: null as number | null
      },
      {
        ref: "CASE-206",
        orderRef: "COD-1039",
        subject: "Package damaged",
        state: "APPEALED",
        reporterRole: "buyer",
        reporterRef: userMap.get("Amani De Silva")!,
        complaintCategory: "DAMAGED",
        desiredOutcome: "REFUND",
        severity: "HIGH",
        responsibility: "COURIER_RELATED",
        resolutionSummary:
          "Seal damage was confirmed in transit by the sorting hub scan history, so the courier bears the cost of the refund.",
        remark:
          "The seal was already broken when the parcel arrived and the inner box was crushed on one corner.",
        createdDaysAgo: 9,
        activityDaysAgo: 4,
        decidedDaysAgo: 5 as number | null
      },
      {
        ref: "CASE-205",
        orderRef: "COD-1043",
        subject: "Cash handover short",
        state: "RESOLVED",
        reporterRole: "seller",
        reporterRef: "demo-owner",
        complaintCategory: "PAYMENT_ISSUE",
        desiredOutcome: "APOLOGY",
        severity: "MEDIUM",
        responsibility: "BUYER_RELATED",
        resolutionSummary:
          "The buyer confirmed a short cash handover and settled the balance the next day, so the complaint is closed with no further action.",
        remark:
          "The courier remitted less than the order total and the buyer was not available at handover to settle the difference.",
        createdDaysAgo: 16,
        activityDaysAgo: 13,
        decidedDaysAgo: 13 as number | null
      }
    ];

    const caseIdByRef = new Map<string, string>();

    for (const c of casesData) {
      const res = await client.query<{ id: string }>(
        `
        INSERT INTO cases (
          display_reference, order_id, subject, state, category, remark,
          reporter_role, reporter_ref, complaint_category, desired_outcome, severity,
          responsibility, resolution_summary, reviewer_note, evidence_count, decided_at,
          created_at, updated_at, last_activity_at
        )
        VALUES (
          $1, $2, $3, $4, 'UNKNOWN', $5,
          $6, $7, $8, $9, $10,
          $11, $12, $12, 0, $13,
          NOW() - ($14 || ' days')::interval,
          NOW() - ($15 || ' days')::interval,
          NOW() - ($15 || ' days')::interval
        )
        RETURNING id
        `,
        [
          c.ref,
          orderIdByRef.get(c.orderRef)!,
          c.subject,
          c.state,
          c.remark,
          c.reporterRole,
          c.reporterRef,
          c.complaintCategory,
          c.desiredOutcome,
          c.severity,
          c.responsibility,
          c.resolutionSummary,
          c.decidedDaysAgo === null ? null : new Date(Date.now() - c.decidedDaysAgo * 86400000).toISOString(),
          String(c.createdDaysAgo),
          String(c.activityDaysAgo)
        ]
      );
      caseIdByRef.set(c.ref, res.rows[0].id);
    }

    const messagesData = [
      {
        caseRef: "CASE-207",
        authorRole: "seller",
        authorRef: "demo-owner",
        body: "We attempted twice and the caller could not give the landmark, so the courier returned the parcel. Please confirm the full address and we can re-dispatch at no charge.",
        daysAgo: 2
      },
      {
        caseRef: "CASE-206",
        authorRole: "buyer",
        authorRef: userMap.get("Amani De Silva")!,
        body: "Photos of the crushed corner are attached. The outer seal was cut before it reached me.",
        daysAgo: 6
      },
      {
        caseRef: "CASE-206",
        authorRole: "seller",
        authorRef: "demo-owner",
        body: "Our packing log shows a sealed box at dispatch. We are asking the courier to check the sorting hub scan history.",
        daysAgo: 5
      },
      {
        caseRef: "CASE-205",
        authorRole: "buyer",
        authorRef: userMap.get("Ravindu Jayasuriya")!,
        body: "The shortfall was due to a cash mix-up on my side. I have settled the balance and confirmed the receipt with the courier.",
        daysAgo: 13
      }
    ];

    for (const message of messagesData) {
      await client.query(
        `
        INSERT INTO complaint_messages (case_id, author_role, author_ref, body, created_at)
        VALUES ($1, $2, $3, $4, NOW() - ($5 || ' days')::interval)
        `,
        [
          caseIdByRef.get(message.caseRef)!,
          message.authorRole,
          message.authorRef,
          message.body,
          String(message.daysAgo)
        ]
      );
    }

    const eventsData = [
      { caseRef: "CASE-208", type: "complaint.created", role: "buyer", ref: "demo-buyer", summary: "Buyer filed a complaint on COD-1048.", daysAgo: 1 },
      { caseRef: "CASE-207", type: "complaint.created", role: "buyer", ref: userMap.get("Ravindu Jayasuriya")!, summary: "Buyer filed a complaint on COD-1045.", daysAgo: 3 },
      { caseRef: "CASE-207", type: "complaint.reply", role: "seller", ref: "demo-owner", summary: "The store replied to CASE-207.", daysAgo: 2 },
      { caseRef: "CASE-206", type: "complaint.created", role: "buyer", ref: userMap.get("Amani De Silva")!, summary: "Buyer filed a complaint on COD-1039.", daysAgo: 9 },
      { caseRef: "CASE-206", type: "evidence.added", role: "buyer", ref: userMap.get("Amani De Silva")!, summary: "Buyer attached evidence: parcel-corner.png.", daysAgo: 6 },
      { caseRef: "CASE-206", type: "complaint.resolved", role: "admin", ref: "demo-admin", summary: "Administrator resolved CASE-206 as COURIER_RELATED.", daysAgo: 5 },
      { caseRef: "CASE-206", type: "complaint.appealed", role: "buyer", ref: userMap.get("Amani De Silva")!, summary: "Buyer appealed the resolution of CASE-206.", daysAgo: 4 },
      { caseRef: "CASE-205", type: "complaint.created", role: "seller", ref: "demo-owner", summary: "Seller filed a complaint on COD-1043.", daysAgo: 16 },
      { caseRef: "CASE-205", type: "complaint.resolved", role: "admin", ref: "demo-admin", summary: "Administrator resolved CASE-205 as BUYER_RELATED.", daysAgo: 13 }
    ];

    for (const event of eventsData) {
      await client.query(
        `
        INSERT INTO complaint_events (case_id, event_type, actor_role, actor_ref, summary, created_at)
        VALUES ($1, $2, $3, $4, $5, NOW() - ($6 || ' days')::interval)
        `,
        [
          caseIdByRef.get(event.caseRef)!,
          event.type,
          event.role,
          event.ref,
          event.summary,
          String(event.daysAgo)
        ]
      );
    }

    await client.query(
      `
      INSERT INTO complaint_appeals (case_id, appellant_role, appellant_ref, reason, created_at)
      VALUES ($1, 'buyer', $3, $2, NOW() - interval '4 days')
      `,
      [
        caseIdByRef.get("CASE-206")!,
        "The hub scan shows the parcel left the store sealed and the damage appeared before delivery to me, so the cost should not fall on the store or on me.",
        userMap.get("Amani De Silva")!
      ]
    );

    // A real 1x1 PNG keeps the evidence preview path exercised by the seed data.
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );
    const evidenceRes = await client.query<{ id: string }>(
      `
      INSERT INTO complaint_evidence (
        case_id, uploaded_by_role, uploaded_by_ref, file_name, content_type, byte_size, sha256, file_data, created_at
      )
      VALUES ($1, 'buyer', $5, 'parcel-corner.png', 'image/png', $2, $3, $4, NOW() - interval '6 days')
      RETURNING id
      `,
      [
        caseIdByRef.get("CASE-206")!,
        pngBytes.length,
        crypto.createHash("sha256").update(pngBytes).digest("hex"),
        pngBytes,
        userMap.get("Amani De Silva")!
      ]
    );
    await client.query("UPDATE cases SET evidence_count = 1 WHERE id = $1", [caseIdByRef.get("CASE-206")!]);
    void evidenceRes;

    console.log("Seeding verified transaction reviews and moderation queue...");
    const buyerToSellerCategories = (rating: number) =>
      JSON.stringify({
        itemAccuracy: rating,
        communication: rating,
        deliveryCare: rating,
        valueForMoney: rating
      });
    const sellerToBuyerCategories = (rating: number) =>
      JSON.stringify({
        communication: rating,
        addressClarity: rating,
        availability: rating,
        paymentReadiness: rating
      });

    const reviewsData = [
      {
        orderRef: "COD-1042",
        direction: "BUYER_TO_SELLER",
        reviewerRole: "buyer",
        reviewerRef: "demo-buyer",
        rating: 5,
        categories: buyerToSellerCategories(5),
        body:
          "Parcel arrived sealed and exactly as described. The courier called ahead and the cash handover took under a minute.",
        state: "PUBLISHED",
        createdDaysAgo: 12,
        publishedDaysAgo: 12
      },
      {
        orderRef: "COD-1042",
        direction: "SELLER_TO_BUYER",
        reviewerRole: "seller",
        reviewerRef: "demo-owner",
        rating: 4,
        categories: sellerToBuyerCategories(4),
        body:
          "Buyer answered the call, confirmed the flat number and had the exact cash ready at handover.",
        state: "PUBLISHED",
        createdDaysAgo: 11,
        publishedDaysAgo: 11
      },
      {
        orderRef: "COD-1047",
        direction: "BUYER_TO_SELLER",
        reviewerRole: "buyer",
        reviewerRef: userMap.get("Dilan Fernando")!,
        rating: 5,
        categories: buyerToSellerCategories(5),
        body:
          "Earbuds matched the listing, the box was sealed and the courier accepted the exact amount without an issue.",
        state: "PUBLISHED",
        createdDaysAgo: 20,
        publishedDaysAgo: 20
      },
      {
        orderRef: "COD-1039",
        direction: "BUYER_TO_SELLER",
        reviewerRole: "buyer",
        reviewerRef: userMap.get("Amani De Silva")!,
        rating: 4,
        categories: buyerToSellerCategories(4),
        body:
          "Brew kit was packed well and arrived on time. One filter was loose in the box, but nothing was cracked.",
        state: "PUBLISHED",
        createdDaysAgo: 8,
        publishedDaysAgo: 8
      },
      {
        orderRef: "COD-1039",
        direction: "SELLER_TO_BUYER",
        reviewerRole: "seller",
        reviewerRef: "demo-owner",
        rating: 3,
        categories: sellerToBuyerCategories(3),
        body:
          "Two delivery attempts were needed because the phone was switched off during the agreed window.",
        state: "PUBLISHED",
        createdDaysAgo: 7,
        publishedDaysAgo: 7
      },
      {
        orderRef: "COD-1043",
        direction: "BUYER_TO_SELLER",
        reviewerRole: "buyer",
        reviewerRef: userMap.get("Ravindu Jayasuriya")!,
        rating: 2,
        categories: buyerToSellerCategories(2),
        body:
          "The air fryer took four days longer than promised and nobody explained the delay until I called the store.",
        state: "HIDDEN",
        createdDaysAgo: 15,
        publishedDaysAgo: 15
      },
      {
        orderRef: "COD-1043",
        direction: "SELLER_TO_BUYER",
        reviewerRole: "seller",
        reviewerRef: "demo-owner",
        rating: 4,
        categories: sellerToBuyerCategories(4),
        body:
          "Buyer was reachable and paid the balance the day after the short handover was reported.",
        state: "PENDING",
        createdDaysAgo: 2,
        publishedDaysAgo: null as number | null
      }
    ];

    const reviewIdByKey = new Map<string, string>();
    for (const review of reviewsData) {
      const res = await client.query<{ id: string }>(
        `
        INSERT INTO reviews (
          order_id, direction, reviewer_role, reviewer_ref, rating, categories, body,
          state, release_at, published_at, created_at, updated_at
        )
        VALUES (
          $1, $2, $3, $4, $5, $6::jsonb, $7,
          $8,
          NOW() - ($9 || ' days')::interval + interval '14 days',
          $10,
          NOW() - ($9 || ' days')::interval,
          NOW() - ($9 || ' days')::interval
        )
        RETURNING id
        `,
        [
          orderIdByRef.get(review.orderRef)!,
          review.direction,
          review.reviewerRole,
          review.reviewerRef,
          review.rating,
          review.categories,
          review.body,
          review.state,
          String(review.createdDaysAgo),
          review.publishedDaysAgo === null
            ? null
            : new Date(Date.now() - review.publishedDaysAgo * 86400000).toISOString()
        ]
      );
      reviewIdByKey.set(`${review.orderRef}:${review.direction}`, res.rows[0].id);
    }

    await client.query(
      `
      INSERT INTO review_reports (review_id, reporter_role, reporter_ref, reason, detail, created_at)
      VALUES ($1, 'buyer', 'demo-buyer', 'FALSE_CLAIM', $2, NOW() - interval '2 days')
      `,
      [
        reviewIdByKey.get("COD-1042:SELLER_TO_BUYER")!,
        "The feedback says two attempts were needed, but the courier called once and delivered on the first visit."
      ]
    );

    await client.query(
      `
      INSERT INTO review_appeals (review_id, appellant_ref, reason, created_at)
      VALUES ($1, $2, $3, NOW() - interval '3 days')
      `,
      [
        reviewIdByKey.get("COD-1043:BUYER_TO_SELLER")!,
        userMap.get("Ravindu Jayasuriya")!,
        "The review describes the actual delivery delay and contains no private information, so hiding it is not justified."
      ]
    );

    const reviewEventsData = [
      { key: "COD-1042:BUYER_TO_SELLER", type: "review.submitted", ref: "demo-buyer", note: "Verified transaction review submitted.", daysAgo: 12 },
      { key: "COD-1042:SELLER_TO_BUYER", type: "review.reported", ref: "demo-buyer", note: "FALSE_CLAIM: attempt count is wrong.", daysAgo: 2 },
      { key: "COD-1043:BUYER_TO_SELLER", type: "moderation.hide", ref: "demo-admin", note: "Hidden after a privacy report while the appeal is reviewed.", daysAgo: 4 },
      { key: "COD-1043:BUYER_TO_SELLER", type: "review.appealed", ref: userMap.get("Ravindu Jayasuriya")!, note: "Author appealed the hiding decision.", daysAgo: 3 }
    ];
    for (const event of reviewEventsData) {
      await client.query(
        `
        INSERT INTO review_events (review_id, event_type, actor_ref, note, created_at)
        VALUES ($1, $2, $3, $4, NOW() - ($5 || ' days')::interval)
        `,
        [
          reviewIdByKey.get(event.key)!,
          event.type,
          event.ref,
          event.note,
          String(event.daysAgo)
        ]
      );
    }

    console.log("Seeding notifications...");
    const notificationsData = [
      {
        ref: "demo-owner",
        role: "seller",
        title: "Complaint needs independent review",
        body: "CASE-207 has responses from both sides and is ready for a decision.",
        view: "complaints",
        target: "CASE-207",
        read: false,
        daysAgo: 2
      },
      {
        ref: "demo-owner",
        role: "seller",
        title: "Review reported",
        body: "A review on COD-1042 was reported and needs moderation.",
        view: "reviews",
        target: "COD-1042",
        read: false,
        daysAgo: 2
      },
      {
        ref: "demo-buyer",
        role: "buyer",
        title: "Your review was published",
        body: "Both sides of COD-1042 have now submitted, so the reviews are public.",
        view: "reviews",
        target: "COD-1042",
        read: false,
        daysAgo: 11
      },
      {
        ref: "demo-buyer",
        role: "buyer",
        title: "Complaint filed",
        body: "CASE-208 was filed on COD-1048 and is waiting for the store.",
        view: "complaints",
        target: "CASE-208",
        read: true,
        daysAgo: 1
      },
      {
        ref: "demo-admin",
        role: "admin",
        title: "Resolution appealed",
        body: "CASE-206 was appealed and needs a fresh independent decision.",
        view: "complaints",
        target: "CASE-206",
        read: false,
        daysAgo: 4
      },
      {
        ref: "demo-admin",
        role: "admin",
        title: "Review moderation appealed",
        body: "The author appealed the moderation decision on COD-1043.",
        view: "reviews",
        target: "COD-1043",
        read: false,
        daysAgo: 3
      }
    ];

    for (const notification of notificationsData) {
      await client.query(
        `
        INSERT INTO notifications (
          recipient_ref, recipient_role, title, body, target_view, target_id, read_at, created_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW() - ($8 || ' days')::interval)
        `,
        [
          notification.ref,
          notification.role,
          notification.title,
          notification.body,
          notification.view,
          notification.target,
          notification.read ? new Date().toISOString() : null,
          String(notification.daysAgo)
        ]
      );
    }

    console.log("Seeding payout reconciliation rows...");
    // Imported statements are re-derived on every read: expectation is the
    // order total minus the courier deduction, and each row below exercises a
    // different control — exact match, genuine under-collection, unmatched
    // deposit and a repeated waybill that must be flagged rather than merged.
    const payoutsData = [
      {
        ref: "ROW-91",
        waybill: "PR-221809",
        payoutRef: "PAYOUT-2026-11-14",
        grossMinor: 1290000,
        deductionMinor: 25000,
        netMinor: 1265000,
        expectedMinor: 1265000,
        status: "MATCHED",
        createdAt: "2026-11-14T09:00:00Z"
      },
      {
        // The courier collected less cash than the order total, so the merchant
        // is genuinely short even though the row is internally consistent.
        ref: "ROW-92",
        waybill: "PR-221600",
        payoutRef: "PAYOUT-2026-11-14",
        grossMinor: 815000,
        deductionMinor: 25000,
        netMinor: 790000,
        expectedMinor: 815000,
        status: "SHORT",
        createdAt: "2026-11-14T09:00:01Z"
      },
      {
        ref: "ROW-93",
        waybill: "DX-804777",
        payoutRef: "PAYOUT-2026-11-14",
        grossMinor: 420000,
        deductionMinor: 25000,
        netMinor: 395000,
        expectedMinor: 0,
        status: "UNMATCHED",
        createdAt: "2026-11-14T09:00:02Z"
      },
      {
        ref: "ROW-94",
        waybill: "PR-221690",
        payoutRef: "PAYOUT-2026-11-13",
        grossMinor: 2190000,
        deductionMinor: 45000,
        netMinor: 2145000,
        expectedMinor: 2145000,
        status: "MATCHED",
        createdAt: "2026-11-13T09:00:00Z"
      },
      {
        // Same waybill as ROW-94: a second settlement that must be flagged.
        ref: "ROW-95",
        waybill: "PR-221690",
        payoutRef: "PAYOUT-2026-11-15",
        grossMinor: 2190000,
        deductionMinor: 45000,
        netMinor: 2145000,
        expectedMinor: 2145000,
        status: "DUPLICATE",
        createdAt: "2026-11-15T09:00:00Z"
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
            status,
            created_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10);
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
          p.status,
          p.createdAt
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
