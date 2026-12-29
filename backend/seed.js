import { connectDB, getRepos, loadProductsFixture, loadSiteImagesFixture, seedAdmin } from "./src/db.js";

async function seed() {
  const info = await connectDB();
  await seedAdmin();

  const products = loadProductsFixture();
  await getRepos().products.replaceAll(products);

  const siteImages = loadSiteImagesFixture();
  await getRepos().siteImages.replaceAll(siteImages);

  const label = info.engine === "sqlite" ? `SQLite (${info.path})` : "MongoDB";
  console.log(`✓ Seeded ${products.length} products and ${siteImages.length} site images into ${label}`);
  console.log(`  Admin account ready: ${(process.env.ADMIN_EMAIL || "admin123@gmail.com").toLowerCase()}`);
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
