const formidable = require("formidable");
const fs = require("fs");
const path = require("path");
const db = require("../db");

const { generateMenuId } = require("../utils/idMenuGenerator");
const { generatePhotoName } = require("../utils/photoNameGenerator");

const { authShopId } = require('../middlewares/auth');

const UPLOAD_DIR = path.join(__dirname, "../menu_uploads");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR);

function createMenu(req, res) {
    const form = new formidable.IncomingForm({
        multiples: false,
    });

    form.parse(req, async (err, fields, files) => {
        if (err) {
            res.writeHead(500, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ message: "Form parsing failed", err }));
        }

        const {
            shop_id,
            name,
            prices,
            category,
            description,
            relate_menu,
            relate_ingredients,
            get_months,
            photo,
        } = fields;

        if (!shop_id || !name || !prices || !category || !photo) {
            res.writeHead(400, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ message: "လိုအပ်ချက်များ မပြည့်စုံပါ" }));
        }

        if (!(await authShopId(req, res, shop_id))) return;

        // ✅ FIX prices
        let pricesJson;
        try {
            const parsed = typeof prices === "string" ? JSON.parse(prices) : prices;
            if (!Array.isArray(parsed)) throw new Error();

            pricesJson = JSON.stringify(
                parsed.map(p => ({
                    size: p.size,
                    price: Number(p.price)
                }))
            );
        } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ message: "Invalid prices JSON" }));
        }

        generateMenuId(db, shop_id, (err, newId) => {
            if (err) {
                res.writeHead(500, { "Content-Type": "application/json" });
                return res.end(JSON.stringify({ message: "ID generation failed" }));
            }

            let photoName = null;

            try {
                if (fields.photo && fields.photo.startsWith("data:image")) {
                    const base64Data = fields.photo.replace(/^data:image\/\w+;base64,/, "");
                    const ext = fields.photo.substring(
                        "data:image/".length,
                        fields.photo.indexOf(";base64")
                    );

                    photoName = generatePhotoName(newId, `photo.${ext}`);

                    fs.writeFileSync(
                        path.join(UPLOAD_DIR, photoName),
                        Buffer.from(base64Data, "base64")
                    );
                } else {
                    return res.end(JSON.stringify({ message: "Invalid base64 photo" }));
                }
            } catch (e) {
                return res.end(JSON.stringify({ message: "Invalid base64 format" }));
            }

            const relateMenuJson = Array.isArray(relate_menu)
                ? JSON.stringify(relate_menu)
                : null;

            const relateIngredientsJson = Array.isArray(relate_ingredients)
                ? JSON.stringify(relate_ingredients)
                : null;

            const monthJson = Array.isArray(get_months)
                ? JSON.stringify(get_months)
                : JSON.stringify(["All months"]);

            const sql = `
                INSERT INTO menu (
                    id, shop_id, name, prices, category, photo,
                    description, relate_menu, relate_ingredients, get_months
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `;

            const values = [
                newId,
                shop_id,
                name,
                pricesJson,
                category,
                photoName,
                description || null,
                relateMenuJson,
                relateIngredientsJson,
                monthJson,
            ];

            db.query(sql, values, (err) => {
                if (err) {
                    return res.end(JSON.stringify({ message: "DB error", err }));
                }
                res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
                res.end(JSON.stringify({
                    message: "Menu ကို အောင်မြင်စွာ အသစ်ထည့်သွင်း ပြီးပါပြီ",
                    id: newId,
                }));
            });
        });
    });
}

function updateMenu(req, res, id) {
  let body = "";

  req.on("data", chunk => {
    body += chunk.toString();
  });

  req.on("end", () => {
    try {
      const {
        name,
        prices,
        category,
        description,
        relate_menu,
        relate_ingredients,
        get_months,
        photo
      } = JSON.parse(body);

      if (!id) {
        return res.end(JSON.stringify({ message: "Menu ID is required" }));
      }

      // ✅ FIX prices
      let pricesJson;
      try {
        const parsed = typeof prices === "string" ? JSON.parse(prices) : prices;
        pricesJson = JSON.stringify(parsed.map(p => ({
          size: p.size,
          price: Number(p.price)
        })));
      } catch {
        return res.end(JSON.stringify({ message: "Invalid prices JSON" }));
      }

      db.query("SELECT photo FROM menu WHERE id = ?", [id], (err, result) => {
        if (err || result.length === 0) {
          return res.end(JSON.stringify({ message: "Menu not found" }));
        }

        let oldPhoto = result[0].photo;
        let newPhotoName = oldPhoto;

        try {

          if (photo && photo.startsWith("data:image")) {

            const matches = photo.match(/^data:(.+);base64,(.+)$/);

            if (!matches) {
              return res.end(JSON.stringify({ message: "Invalid base64 format" }));
            }

            const mimeType = matches[1];
            const base64Data = matches[2];
            const ext = mimeType.split("/")[1].replace("jpeg", "jpg");

            const photoName = generatePhotoName(id, `photo.${ext}`);

            fs.writeFileSync(
              path.join(UPLOAD_DIR, photoName),
              Buffer.from(base64Data, "base64")
            );

            if (oldPhoto && fs.existsSync(path.join(UPLOAD_DIR, oldPhoto))) {
              fs.unlinkSync(path.join(UPLOAD_DIR, oldPhoto));
            }

            newPhotoName = photoName;
          }

          // 🔥 FORCE FIX OLD DATA
          else if (oldPhoto && !path.extname(oldPhoto)) {

            const possibleExts = [".jpg", ".png", ".jpeg", ".webp"];
            let found = false;

            for (let ext of possibleExts) {
              const testPath = path.join(UPLOAD_DIR, oldPhoto + ext);

              if (fs.existsSync(testPath)) {
                newPhotoName = oldPhoto + ext;
                found = true;
                break;
              }
            }

            // 🔥 if not found → default to .jpg
            if (!found) {
              newPhotoName = oldPhoto + ".jpg";
            }
          }

        } catch (e) {
          console.log("PHOTO ERROR:", e.message);
          return res.end(JSON.stringify({ message: "Photo processing failed" }));
        }

        const sql = `
                    UPDATE menu SET
                        name=?, prices=?, category=?, photo=?,
                        description=?, relate_menu=?, relate_ingredients=?, get_months=?
                    WHERE id=?
                `;

        db.query(sql, [
          name || null,
          pricesJson,
          category || null,
          newPhotoName,
          description || null,
          Array.isArray(relate_menu) ? JSON.stringify(relate_menu) : null,
          Array.isArray(relate_ingredients) ? JSON.stringify(relate_ingredients) : null,
          Array.isArray(get_months) ? JSON.stringify(get_months) : null,
          id
        ], (err) => {
          if (err) {
            return res.end(JSON.stringify({ message: "DB update error", err }));
          }

          res.end(JSON.stringify({
            message: "Menu ကို အောင်မြင်စွာ ပြင်ဆင် ပြီးပါပြီ",
            photo: newPhotoName
          }));
        });
      });

    } catch (err) {
      return res.end(JSON.stringify({
        message: "Invalid JSON",
        error: err.message
      }));
    }
  });
}

function updateMenuForWeb(req, res, id) {
  const form = new formidable.IncomingForm({
    multiples: false,
    keepExtensions: true,
  });

  form.parse(req, (err, fields, files) => {
    if (err) {
      return res.end(JSON.stringify({
        message: "Form parse error",
        error: err.message
      }));
    }

    const safeJsonParse = (value) => {
      if (!value) return null;
      try {
        const val = Array.isArray(value) ? value[0] : value;
        return typeof val === "string" ? JSON.parse(val) : val;
      } catch (e) {
        return null;
      }
    };

    try {
      const name = Array.isArray(fields.name) ? fields.name[0] : fields.name;
      const category = Array.isArray(fields.category) ? fields.category[0] : fields.category;
      const description = Array.isArray(fields.description) ? fields.description[0] : fields.description;

      const prices = Array.isArray(fields.prices) ? fields.prices[0] : fields.prices;

      const relate_menu = safeJsonParse(fields.relate_menu);
      const relate_ingredients = safeJsonParse(fields.relate_ingredients);
      const get_months = safeJsonParse(fields.get_months);

      const photo = Array.isArray(files.photo)
        ? files.photo[0]
        : files.photo;

      if (!id) {
        return res.end(JSON.stringify({ message: "Menu ID is required" }));
      }

      // ✅ FIX prices
      let pricesJson;
      try {
        const parsed = typeof prices === "string" ? JSON.parse(prices) : prices;

        pricesJson = JSON.stringify(
          parsed.map(p => ({
            size: p.size,
            price: Number(p.price)
          }))
        );
      } catch {
        return res.end(JSON.stringify({ message: "Invalid prices JSON" }));
      }

      db.query("SELECT photo FROM menu WHERE id = ?", [id], (err, result) => {
        if (err || result.length === 0) {
          return res.end(JSON.stringify({ message: "Menu not found" }));
        }

        let oldPhoto = result[0].photo;
        let newPhotoName = oldPhoto;

        try {
          if (photo) {
            const ext = path
              .extname(photo.originalFilename || photo.newFilename)
              .replace(".jpeg", ".jpg");

            const photoName = generatePhotoName(id, `photo${ext}`);

            fs.copyFileSync(
              photo.filepath,
              path.join(UPLOAD_DIR, photoName)
            );

            if (
              oldPhoto &&
              oldPhoto !== photoName &&
              fs.existsSync(path.join(UPLOAD_DIR, oldPhoto))
            ) {
              fs.unlinkSync(path.join(UPLOAD_DIR, oldPhoto));
            }

            newPhotoName = photoName;
          }

          // 🔥 FORCE FIX OLD DATA
          else if (oldPhoto && !path.extname(oldPhoto)) {
            const possibleExts = [".jpg", ".png", ".jpeg", ".webp"];
            let found = false;

            for (let ext of possibleExts) {
              const testPath = path.join(UPLOAD_DIR, oldPhoto + ext);

              if (fs.existsSync(testPath)) {
                newPhotoName = oldPhoto + ext;
                found = true;
                break;
              }
            }

            if (!found) {
              newPhotoName = oldPhoto + ".jpg";
            }
          }

        } catch (e) {
          console.log("PHOTO ERROR:", e);
          return res.end(JSON.stringify({
            message: "Photo processing failed"
          }));
        }

        const sql = `
          UPDATE menu SET
            name=?, prices=?, category=?, photo=?,
            description=?, relate_menu=?, relate_ingredients=?, get_months=?
          WHERE id=?
        `;

        db.query(
          sql,
          [
            name || null,
            pricesJson,
            category || null,
            newPhotoName,
            description || null,
            Array.isArray(relate_menu) ? JSON.stringify(relate_menu) : null,
            Array.isArray(relate_ingredients) ? JSON.stringify(relate_ingredients) : null,
            Array.isArray(get_months) ? JSON.stringify(get_months) : null,
            id
          ],
          (err) => {
            if (err) {
              return res.end(JSON.stringify({
                message: "DB update error",
                err
              }));
            }

            res.end(JSON.stringify({
              message: "Menu ကို အောင်မြင်စွာ ပြင်ဆင် ပြီးပါပြီ",
              photo: newPhotoName
            }));
          }
        );
      });

    } catch (err) {
      return res.end(JSON.stringify({
        message: "Invalid Form Data",
        error: err.message
      }));
    }
  });
}

function deleteMenu(req, res, id) {
    if (!id) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ message: "Menu ID is required" }));
    }

    // 1. Find old photo first
    db.query(
        "SELECT photo FROM menu WHERE id = ?",
        [id],
        (err, result) => {
            if (err || result.length === 0) {
                res.writeHead(404, { "Content-Type": "application/json" });
                return res.end(JSON.stringify({ message: "Menu not found" }));
            }

            const photoName = result[0].photo;

            // 2. Delete DB row
            db.query("DELETE FROM menu WHERE id = ?", [id], (err2) => {
                if (err2) {
                    res.writeHead(500, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({ message: "Delete failed", err2 }));
                }

                // 3. Delete photo file
                const photoPath = path.join(UPLOAD_DIR, photoName);
                if (fs.existsSync(photoPath)) fs.unlinkSync(photoPath);

                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(
                    JSON.stringify({
                        message: "Menu ကို အောင်မြင်စွာ ဖျက်ပြီးပါပြီ",
                        id,
                    })
                );
            });
        }
    );
}

function getMenuByShopId(req, res, shopId) {
  const shopSql = `
    SELECT 
    s.id, 
    s.shopkeeper_name, 
    s.shop_name, 
    s.email, 
    s.phone, 
    s.photo, 
    IFNULL(s.logo, NULL) AS logo,
    (SELECT deli_fees FROM server WHERE id = 1) AS deli_fees,
    s.items, 
    s.address, 
    s.location, 
    s.status,
    s.categories,
    s.payments,
    s.have_deliverymen,
    s.deli_fees_method,
    s.open_shop,
    s.open_shop_deli,
    s.permission, 
    s.created_at
    FROM shops s
    WHERE s.id = ?
    LIMIT 1
  `;

  db.query(shopSql, [shopId], (err, shopResult) => {
    if (err) {
      return res.end(JSON.stringify({ message: "Shop fetch error" }));
    }

    if (!shopResult || shopResult.length === 0) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ message: "Shop မရှိသေးပါ" }));
    }

    const shopInfo = shopResult[0];

    const categoriesSql = `SELECT id, name FROM categories`;

    db.query(categoriesSql, (err, categories) => {
      if (err) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ message: "Category fetch error" }));
      }

      const categoryMap = {};
      categories.forEach((c) => (categoryMap[c.id] = c.name));

      const menuSql = `SELECT * FROM menu WHERE shop_id = ? ORDER BY complete_order DESC`;

      db.query(menuSql, [shopId], (err, menus) => {
        if (err) {
          res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
          return res.end(JSON.stringify({ message: "Menu fetch error" }));
        }

        let processedMenus = new Array(menus.length);
        let pending = menus.length;

        if (pending === 0) {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          return res.end(JSON.stringify({ shop: shopInfo, menus: [] }));
        }

        menus.forEach((menu, index) => {
          let relateMenuIds = [];
          let relateIngredientsIds = [];

          try {
            relateMenuIds = Array.isArray(menu.relate_menu)
              ? menu.relate_menu
              : JSON.parse(menu.relate_menu || "[]");
          } catch {}

          try {
            relateIngredientsIds = Array.isArray(menu.relate_ingredients)
              ? menu.relate_ingredients
              : JSON.parse(menu.relate_ingredients || "[]");
          } catch {}

          const fetchRelateMenu = new Promise((resolve) => {
            if (relateMenuIds.length === 0) return resolve([]);

            const sql = `
              SELECT id, name, prices, category, photo
              FROM menu
              WHERE id IN (${relateMenuIds.map(() => "?").join(",")})
            `;

            db.query(sql, relateMenuIds, (err, result) => {
              if (err) return resolve([]);

              resolve(
                result.map((m) => ({
                  id: m.id,
                  name: m.name,
                  prices: m.prices,
                  category: categoryMap[m.category] || m.category,
                  photo: m.photo,
                }))
              );
            });
          });

          const fetchRelateIngredients = new Promise((resolve) => {
            if (relateIngredientsIds.length === 0) return resolve([]);

            const sql = `
              SELECT id, name, photo, prices
              FROM ingredients
              WHERE id IN (${relateIngredientsIds.map(() => "?").join(",")})
            `;

            db.query(sql, relateIngredientsIds, (err, result) => {
              if (err) return resolve([]);

              resolve(
                result.map((i) => ({
                  id: i.id,
                  name: i.name,
                  photo: i.photo,
                  prices: i.prices,
                }))
              );
            });
          });

          Promise.all([fetchRelateMenu, fetchRelateIngredients]).then(
            ([relatedMenus, relatedIngredients]) => {
              processedMenus[index] = {
                id: menu.id,
                shop_id: menu.shop_id,
                name: menu.name,
                prices: typeof menu.prices === "string"
                  ? JSON.parse(menu.prices)
                  : menu.prices,
                category_id: menu.category,
                category: categoryMap[menu.category] || menu.category,
                photo: menu.photo,
                description: menu.description,
                complete_order: menu.complete_order,
                rating: menu.rating,
                rating_count: menu.rating_count,
                open_shop: shopResult.open_shop,
                open_menu: menu.open_menu,
                shop_location: shopInfo.location,
                created_at: menu.created_at,
                get_months: (() => {
                  try {
                    return Array.isArray(menu.get_months)
                      ? menu.get_months
                      : JSON.parse(menu.get_months || '["All months"]');
                  } catch {
                    return ["All months"];
                  }
                })(),
                relate_menu: relatedMenus,
                relate_ingredients: relatedIngredients,
              };

              pending--;
              if (pending === 0) {
                res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
                res.end(JSON.stringify({
                  shop: shopInfo,
                  menus: processedMenus,
                }));
              }
            }
          );
        });
      });
    });
  });
}

function getAllShopsWithMenus(req, res) {
  const shopSql = `
    SELECT id, shop_name, shopkeeper_name, photo, IFNULL(logo, NULL) AS logo, phone, categories, address, payments, have_deliverymen, deli_fees_method, total_orders, open_shop, location
    FROM shops WHERE permission = 'approved'
    ORDER BY total_orders DESC
  `;

  db.query(shopSql, (err, shops) => {
    if (err) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ message: "Shop fetch error" }));
    }

    if (!shops || shops.length === 0) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ shops: [] }));
    }

    const categoriesSql = `SELECT id, name FROM categories`;

    db.query(categoriesSql, (err, categories) => {
      if (err) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ message: "Category fetch error" }));
      }

      const serverSql = `SELECT server FROM server LIMIT 1`;

      db.query(serverSql, (err, serverResult) => {
        const openDeli = !err && serverResult.length > 0
          ? serverResult[0].server
          : 0;

        const categoryMap = {};
        categories.forEach(c => (categoryMap[c.id] = c.name));

        let processedShops = new Array(shops.length);
        let shopPending = shops.length;

        shops.forEach((shop, shopIndex) => {
          const menuSql = `
            SELECT * FROM menu
            WHERE shop_id = ?
            ORDER BY complete_order DESC
          `;

          db.query(menuSql, [shop.id], (err, menus) => {
            if (err) menus = [];

            let processedMenus = new Array(menus.length);
            let menuPending = menus.length;

            if (menuPending === 0) {
              processedShops[shopIndex] = { 
                shop: {
                  ...shop,
                  open_deli: openDeli
                },
                menus: [] 
              };
              shopPending--;
              if (shopPending === 0) sendResponse();
              return;
            }

            menus.forEach((menu, menuIndex) => {
              let relateMenuIds = [];
              let relateIngredientsIds = [];

              try {
                relateMenuIds = Array.isArray(menu.relate_menu)
                  ? menu.relate_menu
                  : JSON.parse(menu.relate_menu || "[]");
              } catch {}

              try {
                relateIngredientsIds = Array.isArray(menu.relate_ingredients)
                  ? menu.relate_ingredients
                  : JSON.parse(menu.relate_ingredients || "[]");
              } catch {}

              const fetchRelateMenu = new Promise(resolve => {
                if (relateMenuIds.length === 0) return resolve([]);

                const sql = `
                  SELECT id, name, prices, category, photo
                  FROM menu
                  WHERE id IN (${relateMenuIds.map(() => "?").join(",")})
                `;

                db.query(sql, relateMenuIds, (err, result) => {
                  if (err) return resolve([]);

                  resolve(
                    result.map(m => ({
                      id: m.id,
                      name: m.name,
                      prices: m.prices,
                      category: categoryMap[m.category] || m.category,
                      photo: m.photo
                    }))
                  );
                });
              });

              const fetchRelateIngredients = new Promise(resolve => {
                if (relateIngredientsIds.length === 0) return resolve([]);

                const sql = `
                  SELECT id, name, photo, prices
                  FROM ingredients
                  WHERE id IN (${relateIngredientsIds.map(() => "?").join(",")})
                `;

                db.query(sql, relateIngredientsIds, (err, result) => {
                  if (err) return resolve([]);

                  resolve(
                    result.map(i => ({
                      id: i.id,
                      name: i.name,
                      photo: i.photo,
                      prices: i.prices
                    }))
                  );
                });
              });

              Promise.all([fetchRelateMenu, fetchRelateIngredients]).then(
                ([relatedMenus, relatedIngredients]) => {
                  processedMenus[menuIndex] = {
                    id: menu.id,
                    shop_id: menu.shop_id,
                    shop_name: shop.shop_name,
                    name: menu.name,
                    prices: typeof menu.prices === "string"
                      ? JSON.parse(menu.prices)
                      : menu.prices,
                    category_id: menu.category,
                    category: categoryMap[menu.category] || menu.category,
                    photo: menu.photo,
                    description: menu.description,
                    complete_order: menu.complete_order,
                    rating: menu.rating,
                    rating_count: menu.rating_count,
                    open_deli: openDeli,
                    open_shop: shop.open_shop,
                    open_menu: menu.open_menu,
                    shop_location: shop.location,
                    created_at: menu.created_at,
                    get_months: (() => {
                      try {
                        return Array.isArray(menu.get_months)
                          ? menu.get_months
                          : JSON.parse(menu.get_months || '["All months"]');
                      } catch {
                        return ["All months"];
                      }
                    })(),
                    relate_menu: relatedMenus,
                    relate_ingredients: relatedIngredients
                  };

                  menuPending--;
                  if (menuPending === 0) {
                    processedShops[shopIndex] = {
                      shop: {
                        ...shop,
                        open_deli: openDeli
                      },
                      menus: processedMenus
                    };
                    shopPending--;
                    if (shopPending === 0) sendResponse();
                  }
                }
              );
            });
          });
        });

        function sendResponse() {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ shops: processedShops }));
        }
      });
    });
  });
}

function getAllShopsWithMenusByCategories(req, res, category) {
  const shopSql = `
    SELECT id, shop_name, shopkeeper_name, photo, IFNULL(logo, NULL) AS logo, phone, categories, address, payments, have_deliverymen, deli_fees_method, total_orders, open_shop, location
    FROM shops WHERE permission = 'approved' AND JSON_CONTAINS(CAST(categories AS JSON), ?, '$')
    ORDER BY total_orders DESC
  `;

  db.query(shopSql, [JSON.stringify(Number(category))], (err, shops) => {
    if (err) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ message: "Shop fetch error" }));
    }

    if (!shops || shops.length === 0) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ shops: [] }));
    }

    const categoriesSql = `SELECT id, name FROM categories`;

    db.query(categoriesSql, (err, categories) => {
      if (err) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ message: "Category fetch error" }));
      }

      const serverSql = `SELECT server FROM server LIMIT 1`;

      db.query(serverSql, (err, serverResult) => {
        const openDeli = !err && serverResult.length > 0
          ? serverResult[0].server
          : 0;

        const categoryMap = {};
        categories.forEach(c => (categoryMap[c.id] = c.name));

        let processedShops = new Array(shops.length);
        let shopPending = shops.length;

        shops.forEach((shop, shopIndex) => {
          const menuSql = `
            SELECT * FROM menu
            WHERE shop_id = ?
            ORDER BY complete_order DESC
          `;

          db.query(menuSql, [shop.id], (err, menus) => {
            if (err) menus = [];

            let processedMenus = new Array(menus.length);
            let menuPending = menus.length;

            if (menuPending === 0) {
              processedShops[shopIndex] = { shop, menus: [] };
              shopPending--;
              if (shopPending === 0) sendResponse();
              return;
            }

            menus.forEach((menu, menuIndex) => {
              let relateMenuIds = [];
              let relateIngredientsIds = [];

              try {
                relateMenuIds = Array.isArray(menu.relate_menu)
                  ? menu.relate_menu
                  : JSON.parse(menu.relate_menu || "[]");
              } catch {}

              try {
                relateIngredientsIds = Array.isArray(menu.relate_ingredients)
                  ? menu.relate_ingredients
                  : JSON.parse(menu.relate_ingredients || "[]");
              } catch {}

              const fetchRelateMenu = new Promise(resolve => {
                if (relateMenuIds.length === 0) return resolve([]);

                const sql = `
                  SELECT id, name, prices, category, photo
                  FROM menu
                  WHERE id IN (${relateMenuIds.map(() => "?").join(",")})
                `;

                db.query(sql, relateMenuIds, (err, result) => {
                  if (err) return resolve([]);

                  resolve(
                    result.map(m => ({
                      id: m.id,
                      name: m.name,
                      prices: m.prices,
                      category: categoryMap[m.category] || m.category,
                      photo: m.photo
                    }))
                  );
                });
              });

              const fetchRelateIngredients = new Promise(resolve => {
                if (relateIngredientsIds.length === 0) return resolve([]);

                const sql = `
                  SELECT id, name, photo, prices
                  FROM ingredients
                  WHERE id IN (${relateIngredientsIds.map(() => "?").join(",")})
                `;

                db.query(sql, relateIngredientsIds, (err, result) => {
                  if (err) return resolve([]);

                  resolve(
                    result.map(i => ({
                      id: i.id,
                      name: i.name,
                      photo: i.photo,
                      prices: i.prices
                    }))
                  );
                });
              });

              Promise.all([fetchRelateMenu, fetchRelateIngredients]).then(
                ([relatedMenus, relatedIngredients]) => {
                  processedMenus[menuIndex] = {
                    id: menu.id,
                    shop_id: menu.shop_id,
                    shop_name: shop.shop_name,
                    name: menu.name,
                    prices: typeof menu.prices === "string"
                      ? JSON.parse(menu.prices)
                      : menu.prices,
                    category_id: menu.category,
                    category: categoryMap[menu.category] || menu.category,
                    photo: menu.photo,
                    description: menu.description,
                    complete_order: menu.complete_order,
                    rating: menu.rating,
                    rating_count: menu.rating_count,
                    open_deli: openDeli,
                    open_shop: shop.open_shop,
                    open_menu: menu.open_menu,
                    shop_location: shop.location,
                    created_at: menu.created_at,
                    get_months: (() => {
                      try {
                        return Array.isArray(menu.get_months)
                          ? menu.get_months
                          : JSON.parse(menu.get_months || '["All months"]');
                      } catch {
                        return ["All months"];
                      }
                    })(),
                    relate_menu: relatedMenus,
                    relate_ingredients: relatedIngredients
                  };

                  menuPending--;
                  if (menuPending === 0) {
                    processedShops[shopIndex] = {
                      shop,
                      menus: processedMenus
                    };
                    shopPending--;
                    if (shopPending === 0) sendResponse();
                  }
                }
              );
            });
          });
        });

        function sendResponse() {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ shops: processedShops }));
        }
      });
    });
  });
}

function countByShopId(req, res, shopId) {
  const ingredientQuery =
    "SELECT COUNT(*) AS ingredientCount FROM ingredients WHERE shop_id = ?";
  const categoryQuery =
    "SELECT COUNT(*) AS categoryCount FROM categories WHERE shop_id = ?";
  const menuQuery =
    "SELECT COUNT(*) AS menusCount FROM menu WHERE shop_id = ?";

  db.query(ingredientQuery, [shopId], (err, ingredientResult) => {
    if (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: err.message }));
    }

    db.query(categoryQuery, [shopId], (err, categoryResult) => {
      if (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: err.message }));
      }

      db.query(menuQuery, [shopId], (err, menuResult) => {
        if (err) {
          res.writeHead(500, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: err.message }));
        }

        const response = {
          ingredientCount: ingredientResult[0].ingredientCount,
          categoryCount: categoryResult[0].categoryCount,
          menusCount: menuResult[0].menusCount
        };

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(response));
      });
    });
  });
}

function openMenu(req, res, id) {

  if (!id) {
    res.writeHead(400, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "Menu ID is required" }));
  }

  const query = `
    UPDATE menu
    SET open_menu = 1
    WHERE id = ?
  `;

  db.query(query, [id], (err, result) => {
    if (err) {
      console.error("Database error:", err);
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "Database error" }));
    }

    if (result.affectedRows === 0) {
      res.writeHead(404, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "Menu not found" }));
    }

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      success: true,
      message: "Menu ဖွင့်လှစ်လိုက်ပါပြီ"
    }));
  });
}

function offMenu(req, res, id) {

  if (!id) {
    res.writeHead(400, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "Menu ID is required" }));
  }

  const query = `
    UPDATE menu
    SET open_menu = 0
    WHERE id = ?
  `;

  db.query(query, [id], (err, result) => {
    if (err) {
      console.error("Database error:", err);
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "Database error" }));
    }

    if (result.affectedRows === 0) {
      res.writeHead(404, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "Menu not found" }));
    }

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      success: true,
      message: "Menu ပိတ်လိုက်ပါပြီ",
      deliveryman_id: id
    }));
  });
}

function newMenu(req, res) {
  const categorySql = `SELECT id, name FROM categories`;

  db.query(categorySql, (err, categories) => {
    if (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ message: "Category fetch error" }));
    }

    const categoryMap = {};
    categories.forEach(c => (categoryMap[c.id] = c.name));

    db.query("SELECT server FROM server LIMIT 1", (err, serverResult) => {

      const openDeli =
        !err && serverResult.length
          ? serverResult[0].server
          : 0;

      const sql = `
        SELECT
          m.*,
          s.shop_name,
          s.shopkeeper_name,
          s.photo AS shop_photo,
          s.phone,
          s.categories,
          s.address,
          s.payments,
          s.have_deliverymen,
          s.deli_fees_method,
          s.total_orders,
          s.open_shop,
          s.location
        FROM menu m
        INNER JOIN shops s
          ON s.id = m.shop_id
        WHERE s.permission='approved'
        ORDER BY m.created_at DESC
        LIMIT 10
      `;

      db.query(sql, (err, menus) => {

        if (err) {
          res.writeHead(500, {
            "Content-Type": "application/json"
          });
          return res.end(JSON.stringify({
            message: "Menu fetch error"
          }));
        }

        if (!menus.length) {
          res.writeHead(200, {
            "Content-Type": "application/json"
          });
          return res.end(JSON.stringify({
            shops: []
          }));
        }

        const shopMap = {};

        let pending = menus.length;

        menus.forEach(menu => {

          let relateMenuIds = [];
          let relateIngredientsIds = [];

          try {
            relateMenuIds = Array.isArray(menu.relate_menu)
              ? menu.relate_menu
              : JSON.parse(menu.relate_menu || "[]");
          } catch {}

          try {
            relateIngredientsIds = Array.isArray(menu.relate_ingredients)
              ? menu.relate_ingredients
              : JSON.parse(menu.relate_ingredients || "[]");
          } catch {}

          const menuPromise = new Promise(resolve => {

            if (!relateMenuIds.length)
              return resolve([]);

            db.query(
              `SELECT id,name,prices,category,photo
               FROM menu
               WHERE id IN (${relateMenuIds.map(()=>"?").join(",")})`,
              relateMenuIds,
              (err, rows) => {

                if (err) return resolve([]);

                resolve(rows.map(r => ({
                  id: r.id,
                  name: r.name,
                  prices: r.prices,
                  category: categoryMap[r.category] || r.category,
                  photo: r.photo
                })));
              }
            );

          });

          const ingredientPromise = new Promise(resolve => {

            if (!relateIngredientsIds.length)
              return resolve([]);

            db.query(
              `SELECT id,name,photo,prices
               FROM ingredients
               WHERE id IN (${relateIngredientsIds.map(()=>"?").join(",")})`,
              relateIngredientsIds,
              (err, rows) => {

                if (err) return resolve([]);

                resolve(rows.map(i => ({
                  id: i.id,
                  name: i.name,
                  photo: i.photo,
                  prices: i.prices
                })));
              }
            );

          });

          Promise.all([
            menuPromise,
            ingredientPromise
          ]).then(([relatedMenus, relatedIngredients]) => {

            if (!shopMap[menu.shop_id]) {

              shopMap[menu.shop_id] = {
                shop: {
                  id: menu.shop_id,
                  shop_name: menu.shop_name,
                  shopkeeper_name: menu.shopkeeper_name,
                  photo: menu.shop_photo,
                  phone: menu.phone,
                  categories:
                    typeof menu.categories === "string"
                      ? JSON.parse(menu.categories || "[]")
                      : menu.categories,
                  address: menu.address,
                  payments:
                    typeof menu.payments === "string"
                      ? JSON.parse(menu.payments || "[]")
                      : menu.payments,
                  have_deliverymen: menu.have_deliverymen,
                  deli_fees_method: menu.deli_fees_method,
                  open_shop: menu.open_shop,
                  location: menu.location
                },
                menus: []
              };

            }

            shopMap[menu.shop_id].menus.push({

              id: menu.id,
              shop_id: menu.shop_id,
              shop_name: menu.shop_name,
              name: menu.name,
              prices:
                typeof menu.prices === "string"
                  ? JSON.parse(menu.prices)
                  : menu.prices,
              category_id: menu.category,
              category:
                categoryMap[menu.category] || menu.category,
              photo: menu.photo,
              description: menu.description,
              complete_order: menu.complete_order,
              rating: menu.rating,
              rating_count: menu.rating_count,
              open_deli: openDeli,
              open_shop: menu.open_shop,
              open_menu: menu.open_menu,
              shop_location: menu.location,
              created_at: menu.created_at,
              get_months: (() => {
                try {
                  return Array.isArray(menu.get_months)
                    ? menu.get_months
                    : JSON.parse(
                        menu.get_months || '["All months"]'
                      );
                } catch {
                  return ["All months"];
                }
              })(),
              relate_menu: relatedMenus,
              relate_ingredients: relatedIngredients

            });

            pending--;

            if (pending === 0) {

              res.writeHead(200, {
                "Content-Type": "application/json; charset=utf-8"
              });

              res.end(JSON.stringify({
                shops: Object.values(shopMap)
              }));

            }

          });

        });

      });

    });

  });

}

function popularMenu(req, res) {

  const categoriesSql = `SELECT id, name FROM categories`;

  db.query(categoriesSql, (err, categories) => {

    if (err) {
      res.writeHead(500, {
        "Content-Type": "application/json; charset=utf-8"
      });
      return res.end(JSON.stringify({
        message: "Category fetch error"
      }));
    }

    const categoryMap = {};
    categories.forEach(c => {
      categoryMap[c.id] = c.name;
    });

    db.query(
      "SELECT server FROM server LIMIT 1",
      (err, serverResult) => {

        const openDeli =
          !err && serverResult.length
            ? serverResult[0].server
            : 0;

        // Top 10 most ordered menu
        const popularSql = `
          SELECT
              jt.menu_id,
              COUNT(*) AS total_orders,
              MIN(m.created_at) AS oldest_menu
          FROM orders o
          JOIN JSON_TABLE(
              o.orders,
              '$[*]'
              COLUMNS(
                  menu_id VARCHAR(50) PATH '$.menu_id'
              )
          ) jt
          JOIN menu m
            ON m.id COLLATE utf8mb4_0900_ai_ci
            = jt.menu_id COLLATE utf8mb4_0900_ai_ci
          GROUP BY jt.menu_id
          ORDER BY total_orders DESC, oldest_menu ASC
          LIMIT 10;
        `;

        db.query(popularSql, (err, popularMenus) => {

          if (err) {
            res.writeHead(500, {
              "Content-Type": "application/json; charset=utf-8"
            });
            return res.end(JSON.stringify({
              message: err.message
            }));
          }

          if (popularMenus.length === 0) {
            res.writeHead(200, {
              "Content-Type": "application/json; charset=utf-8"
            });
            return res.end(JSON.stringify({
              shops: []
            }));
          }

          const menuIds = popularMenus.map(item => item.menu_id);

          const menuSql = `
            SELECT
                m.*,
                s.shop_name,
                s.shopkeeper_name,
                s.photo AS shop_photo,
                s.phone,
                s.categories,
                s.address,
                s.payments,
                s.have_deliverymen,
                s.deli_fees_method,
                s.total_orders,
                s.open_shop,
                s.location
            FROM menu m
            JOIN shops s
              ON s.id = m.shop_id
            WHERE m.id IN (${menuIds.map(() => "?").join(",")})
              AND s.permission='approved'
          `;

          db.query(menuSql, menuIds, (err, menus) => {

            if (err) {
              res.writeHead(500, {
                "Content-Type": "application/json; charset=utf-8"
              });
              return res.end(JSON.stringify({
                message: err.message
              }));
            }

            const orderMap = {};

            menuIds.forEach((id, index) => {
              orderMap[id] = index;
            });

            menus.sort((a, b) => orderMap[a.id] - orderMap[b.id]);

            const shopMap = {};

            let pending = menus.length;

            if (pending === 0) {
              res.writeHead(200, {
                "Content-Type": "application/json; charset=utf-8"
              });
              return res.end(JSON.stringify({
                shops: []
              }));
            }

            menus.forEach(menu => {
              let relateMenuIds = [];
              let relateIngredientsIds = [];

              try {
                relateMenuIds = Array.isArray(menu.relate_menu)
                  ? menu.relate_menu
                  : JSON.parse(menu.relate_menu || "[]");
              } catch {}

              try {
                relateIngredientsIds = Array.isArray(menu.relate_ingredients)
                  ? menu.relate_ingredients
                  : JSON.parse(menu.relate_ingredients || "[]");
              } catch {}

              let categories = [];

              try {
                  categories = typeof menu.categories === "string"
                      ? JSON.parse(menu.categories || "[]")
                      : menu.categories;
              } catch {
                  categories = [];
              }

              const fetchRelateMenu = new Promise(resolve => {

                if (relateMenuIds.length === 0)
                  return resolve([]);

                const sql = `
                  SELECT
                    id,
                    name,
                    prices,
                    category,
                    photo
                  FROM menu
                  WHERE id IN (${relateMenuIds.map(() => "?").join(",")})
                `;

                db.query(sql, relateMenuIds, (err, rows) => {

                  if (err) return resolve([]);

                  resolve(
                    rows.map(item => ({
                      id: item.id,
                      name: item.name,
                      prices: item.prices,
                      category: categoryMap[item.category] || item.category,
                      photo: item.photo
                    }))
                  );

                });

              });

              const fetchRelateIngredients = new Promise(resolve => {

                if (relateIngredientsIds.length === 0)
                  return resolve([]);

                const sql = `
                  SELECT
                    id,
                    name,
                    photo,
                    prices
                  FROM ingredients
                  WHERE id IN (${relateIngredientsIds.map(() => "?").join(",")})
                `;

                db.query(sql, relateIngredientsIds, (err, rows) => {

                  if (err) return resolve([]);

                  resolve(
                    rows.map(item => ({
                      id: item.id,
                      name: item.name,
                      photo: item.photo,
                      prices: item.prices
                    }))
                  );

                });

              });

              Promise.all([
                fetchRelateMenu,
                fetchRelateIngredients
              ]).then(([relatedMenus, relatedIngredients]) => {

                if (!shopMap[menu.shop_id]) {
                  shopMap[menu.shop_id] = {
                    shop: {
                      id: menu.shop_id,
                      shop_name: menu.shop_name,
                      shopkeeper_name: menu.shopkeeper_name,
                      photo: menu.shop_photo,
                      phone: menu.phone,
                      categories: categories,
                      address: menu.address,
                      payments:
                        typeof menu.payments === "string"
                          ? JSON.parse(menu.payments || "[]")
                          : menu.payments,
                      have_deliverymen: menu.have_deliverymen,
                      deli_fees_method: menu.deli_fees_method,
                      open_shop: menu.open_shop,
                      location: menu.location
                    },
                    menus: []
                  };

                }

                shopMap[menu.shop_id].menus.push({

                  id: menu.id,
                  shop_id: menu.shop_id,
                  shop_name: menu.shop_name,
                  name: menu.name,

                  prices:
                    typeof menu.prices === "string"
                      ? JSON.parse(menu.prices)
                      : menu.prices,

                  category_id: menu.category,
                  category: categoryMap[menu.category] || menu.category,

                  photo: menu.photo,
                  description: menu.description,

                  complete_order: menu.complete_order,

                  rating: menu.rating,
                  rating_count: menu.rating_count,

                  open_deli: openDeli,
                  open_shop: menu.open_shop,
                  open_menu: menu.open_menu,

                  shop_location: menu.location,

                  created_at: menu.created_at,

                  get_months: (() => {
                    try {
                      return Array.isArray(menu.get_months)
                        ? menu.get_months
                        : JSON.parse(menu.get_months || '["All months"]');
                    } catch {
                      return ["All months"];
                    }
                  })(),

                  relate_menu: relatedMenus,
                  relate_ingredients: relatedIngredients

                });

                pending--;

                if (pending === 0) {

                  const shops = Object.values(shopMap);

                  res.writeHead(200, {
                    "Content-Type": "application/json; charset=utf-8"
                  });

                  res.end(JSON.stringify({
                    shops
                  }));
                }
              });
            })
          })
        })
      }
    )
  })
}


async function create_Main_Menu(req, res) {
    let connection;
    let lockAcquired = false;

    const sendResponse = (statusCode, data) => {
        res.writeHead(statusCode, {
            'Content-Type': 'application/json; charset=utf-8'
        });
        return res.end(JSON.stringify(data));
    };

    try {
        // Read request body (Pure Node.js)
        let body = {};

        if (req.body && typeof req.body === 'object') {
            body = req.body;
        } else {
            body = await new Promise((resolve, reject) => {
                let rawData = '';

                req.on('data', chunk => {
                    rawData += chunk.toString();
                });

                req.on('end', () => {
                    try {
                        resolve(rawData ? JSON.parse(rawData) : {});
                    } catch (error) {
                        reject(new Error('Invalid JSON body'));
                    }
                });

                req.on('error', reject);
            });
        }

        const { menu_id, main_menu } = body;

        // Validate menu_id
        if (
            typeof menu_id !== 'string' ||
            !menu_id.trim()
        ) {
            return sendResponse(400, {
                success: false,
                message: 'menu_id is required'
            });
        }

        // Validate main_menu (1 - 20)
        if (
            !Number.isInteger(main_menu) ||
            main_menu < 1 ||
            main_menu > 20
        ) {
            return sendResponse(400, {
                success: false,
                message: 'main_menu must be an integer from 1 to 20'
            });
        }

        connection = await new Promise((resolve, reject) => {
            db.getConnection((err, conn) => {
                if (err) return reject(err);
                resolve(conn);
            });
        });

        // Global lock
        const lockResult = await new Promise((resolve, reject) => {
            connection.query(
                'SELECT GET_LOCK(?, 5) AS lock_status',
                ['global_main_menu_assignment'],
                (err, results) => {
                    if (err) return reject(err);
                    resolve(results);
                }
            );
        });

        if (lockResult[0].lock_status !== 1) {
            return sendResponse(503, {
                success: false,
                message: 'Main Menu is busy. Please try again.'
            });
        }

        lockAcquired = true;

        // Check existing menu
        const menus = await new Promise((resolve, reject) => {
            connection.query(
                `SELECT id, main_menu
                 FROM menu
                 WHERE id = ?
                 LIMIT 1`,
                [menu_id.trim()],
                (err, results) => {
                    if (err) return reject(err);
                    resolve(results);
                }
            );
        });

        if (menus.length === 0) {
            return sendResponse(404, {
                success: false,
                message: 'Menu not found'
            });
        }

        const currentMenu = menus[0];

        // Check whether another menu already uses this number
        const occupied = await new Promise((resolve, reject) => {
            connection.query(
                `SELECT id
                 FROM menu
                 WHERE main_menu = ?
                   AND id <> ?
                 LIMIT 1`,
                [main_menu, menu_id.trim()],
                (err, results) => {
                    if (err) return reject(err);
                    resolve(results);
                }
            );
        });

        if (occupied.length > 0) {
            return sendResponse(409, {
                success: false,
                message: `Main Menu ${main_menu} is already assigned`
            });
        }

        // Create / Update assignment
        await new Promise((resolve, reject) => {
            connection.query(
                `UPDATE menu
                 SET main_menu = ?
                 WHERE id = ?`,
                [main_menu, menu_id.trim()],
                (err, results) => {
                    if (err) return reject(err);
                    resolve(results);
                }
            );
        });

        return sendResponse(200, {
            success: true,
            message: 'Main Menu assigned successfully',
            data: {
                menu_id: currentMenu.id,
                previous_main_menu: currentMenu.main_menu,
                main_menu: main_menu
            }
        });

    } catch (error) {
        console.error('create_Main_Menu error:', error);

        return sendResponse(500, {
            success: false,
            message: 'Failed to assign Main Menu'
        });

    } finally {
        if (connection) {
            try {
                if (lockAcquired) {
                    await new Promise((resolve, reject) => {
                        connection.query(
                            'SELECT RELEASE_LOCK(?)',
                            ['global_main_menu_assignment'],
                            (err, results) => {
                                if (err) return reject(err);
                                resolve(results);
                            }
                        );
                    });
                }
            } catch (error) {
                console.error(
                    'Failed to release Main Menu lock:',
                    error
                );
            } finally {
                connection.release();
            }
        }
    }
}


function get10MainMenu(req, res) {

  function sendJson(statusCode, data) {
    res.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8"
    });
    res.end(JSON.stringify(data));
  }

  function parseJson(value, fallback = null) {
    if (value == null || value === "") return fallback;

    if (typeof value !== "string") return value;

    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }

  // 1. Get categories
  const categorySql = `
    SELECT id, name
    FROM categories
  `;

  db.query(categorySql, (err, categories) => {

    if (err) {
      console.error("Category fetch error:", err);

      return sendJson(500, {
        success: false,
        message: "Category fetch error"
      });
    }

    const categoryMap = {};

    categories.forEach(c => {
      categoryMap[c.id] = c.name;
    });

    // 2. Get delivery server status
    db.query(
      "SELECT server FROM server LIMIT 1",
      (serverError, serverResult) => {

        const openDeli =
          !serverError && serverResult.length
            ? serverResult[0].server
            : 0;

        // 3. Get Main Menu 1 to 10
        const sql = `
          SELECT
            m.*,
            s.shop_name,
            s.shopkeeper_name,
            s.photo AS shop_photo,
            s.phone,
            s.categories,
            s.address,
            s.payments,
            s.have_deliverymen,
            s.deli_fees_method,
            s.total_orders,
            s.open_shop,
            s.location
          FROM menu m
          INNER JOIN shops s
            ON s.id = m.shop_id
          WHERE s.permission = 'approved'
            AND m.main_menu BETWEEN 1 AND 10
          ORDER BY m.main_menu ASC
          LIMIT 10
        `;

        db.query(sql, (err, menus) => {

          if (err) {
            console.error("Main Menu fetch error:", err);

            return sendJson(500, {
              success: false,
              message: "Main Menu fetch error"
            });
          }

          if (!menus.length) {
            return sendJson(200, {
              shops: []
            });
          }

          const shopMap = {};
          let pending = menus.length;

          menus.forEach(menu => {

            const relateMenuIds = parseJson(
              menu.relate_menu,
              []
            );

            const relateIngredientsIds = parseJson(
              menu.relate_ingredients,
              []
            );

            // 4. Get related menus
            const menuPromise = new Promise(resolve => {

              if (
                !Array.isArray(relateMenuIds) ||
                !relateMenuIds.length
              ) {
                return resolve([]);
              }

              const placeholders = relateMenuIds
                .map(() => "?")
                .join(",");

              db.query(
                `SELECT id, name, prices, category, photo
                 FROM menu
                 WHERE id IN (${placeholders})`,
                relateMenuIds,
                (err, rows) => {

                  if (err) {
                    console.error("Related menu error:", err);
                    return resolve([]);
                  }

                  // Keep the original related-menu order
                  const rowMap = {};

                  rows.forEach(row => {
                    rowMap[row.id] = row;
                  });

                  const orderedRows = relateMenuIds
                    .map(id => rowMap[id])
                    .filter(Boolean);

                  resolve(
                    orderedRows.map(r => ({
                      id: r.id,
                      name: r.name,
                      prices: parseJson(r.prices, null),
                      category:
                        categoryMap[r.category] || r.category,
                      photo: r.photo
                    }))
                  );
                }
              );

            });

            // 5. Get related ingredients
            const ingredientPromise = new Promise(resolve => {

              if (
                !Array.isArray(relateIngredientsIds) ||
                !relateIngredientsIds.length
              ) {
                return resolve([]);
              }

              const placeholders = relateIngredientsIds
                .map(() => "?")
                .join(",");

              db.query(
                `SELECT id, name, photo, prices
                 FROM ingredients
                 WHERE id IN (${placeholders})`,
                relateIngredientsIds,
                (err, rows) => {

                  if (err) {
                    console.error(
                      "Related ingredients error:",
                      err
                    );
                    return resolve([]);
                  }

                  const rowMap = {};

                  rows.forEach(row => {
                    rowMap[row.id] = row;
                  });

                  const orderedRows = relateIngredientsIds
                    .map(id => rowMap[id])
                    .filter(Boolean);

                  resolve(
                    orderedRows.map(i => ({
                      id: i.id,
                      name: i.name,
                      photo: i.photo,
                      prices: parseJson(i.prices, null)
                    }))
                  );
                }
              );

            });

            // 6. Wait for related data
            Promise.all([
              menuPromise,
              ingredientPromise
            ]).then(([relatedMenus, relatedIngredients]) => {

              // Create shop only once
              if (!shopMap[menu.shop_id]) {

                shopMap[menu.shop_id] = {
                  shop: {
                    id: menu.shop_id,
                    shop_name: menu.shop_name,
                    shopkeeper_name: menu.shopkeeper_name,
                    photo: menu.shop_photo,
                    phone: menu.phone,

                    categories: parseJson(
                      menu.categories,
                      []
                    ),

                    address: menu.address,

                    payments: parseJson(
                      menu.payments,
                      []
                    ),

                    have_deliverymen: menu.have_deliverymen,
                    deli_fees_method: menu.deli_fees_method,
                    open_shop: menu.open_shop,
                    location: parseJson(menu.location, menu.location)
                  },

                  menus: []
                };

              }

              // 7. Add Main Menu details
              shopMap[menu.shop_id].menus.push({

                id: menu.id,
                shop_id: menu.shop_id,
                shop_name: menu.shop_name,

                name: menu.name,

                prices: parseJson(menu.prices, null),

                category_id: menu.category,

                category:
                  categoryMap[menu.category] || menu.category,

                photo: menu.photo,
                description: menu.description,

                complete_order: menu.complete_order,
                rating: menu.rating,
                rating_count: menu.rating_count,

                main_menu: menu.main_menu,

                open_deli: openDeli,
                open_shop: menu.open_shop,
                open_menu: menu.open_menu,

                shop_location: parseJson(
                  menu.location,
                  menu.location
                ),

                created_at: menu.created_at,

                get_months: parseJson(
                  menu.get_months,
                  ["All months"]
                ),

                relate_menu: relatedMenus,

                relate_ingredients: relatedIngredients

              });

              pending--;

              // 8. Return response after all menus are ready
              if (pending === 0) {

                // Keep shop order based on its first Main Menu
                const shops = Object.values(shopMap);

                shops.forEach(group => {
                  group.menus.sort(
                    (a, b) => a.main_menu - b.main_menu
                  );
                });

                shops.sort((a, b) => {
                  return a.menus[0].main_menu -
                         b.menus[0].main_menu;
                });

                return sendJson(200, {
                  shops
                });

              }

            }).catch(error => {
              console.error("Main Menu processing error:", error);

              // Avoid sending multiple responses
              if (pending > 0) {
                pending = 0;

                sendJson(500, {
                  success: false,
                  message: "Main Menu processing error"
                });
              }
            });

          });

        });

      }
    );

  });

}

function getNearestMenu(req, res, id) {

  function sendJson(statusCode, data) {
    res.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8"
    });

    res.end(JSON.stringify(data));
  }

  function parseJson(value, fallback) {
    if (value === null || value === undefined || value === "") {
      return fallback;
    }

    if (typeof value !== "string") {
      return value;
    }

    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }

  if (!id) {
    return sendJson(400, {
      success: false,
      message: "User id is required"
    });
  }

  // --------------------------------------------------
  // Pure Node.js အတွက် Request Body ကို Stream အနေနဲ့ ဖတ်ရှုခြင်း
  // --------------------------------------------------
  let body = '';
  
  req.on('data', chunk => {
    body += chunk;
  });

  req.on('end', () => {
    try {
      req.body = body ? JSON.parse(body) : {};
    } catch (e) {
      req.body = {};
    }

    // Body အကုန်ဖတ်ပြီးမှ ကျန်တဲ့ လုပ်ငန်းစဉ်များကို စတင်ရန်
    processMenuLogic();
  });

  function processMenuLogic() {
    // --------------------------------------------------
    // 1. Get blocks from req.body
    // --------------------------------------------------

    let rawBody = req.body;
    if (typeof rawBody === "string") {
      rawBody = parseJson(rawBody, {});
    }

    let blocks = rawBody && rawBody.blocks;

    if (typeof blocks === "string") {
      const parsedBlocks = parseJson(blocks, null);

      blocks = Array.isArray(parsedBlocks) ? parsedBlocks : [blocks];
    }

    if (!Array.isArray(blocks)) {
      return sendJson(400, {
        success: false,
        message: "Blocks must be an array",
      });
    }

    blocks = [...new Set(
      blocks
        .filter(block => block !== null && block !== undefined)
        .map(block => String(block).trim())
        .filter(Boolean)
    )];

    // User sends empty blocks
    if (blocks.length === 0) {
      return sendJson(200, {
        shops: []
      });
    }

    // --------------------------------------------------
    // 2. Get categories
    // --------------------------------------------------

    const categorySql = `
      SELECT id, name
      FROM categories
    `;

    db.query(categorySql, (err, categories) => {

      if (err) {
        console.error("Category fetch error:", err);

        return sendJson(500, {
          success: false,
          message: "Category fetch error"
        });
      }

      const categoryMap = {};

      categories.forEach(c => {
        categoryMap[c.id] = c.name;
      });

      // --------------------------------------------------
      // 3. Get delivery status
      // --------------------------------------------------

      db.query(
        "SELECT server FROM server LIMIT 1",
        (serverErr, serverResult) => {

          const openDeli =
            !serverErr && serverResult.length
              ? serverResult[0].server
              : 0;

          // --------------------------------------------------
          // 4. Get menus from shops matching blocks
          // --------------------------------------------------

          const placeholders = blocks.map(() => "?").join(",");

          const sql = `
            SELECT
              m.*,
              s.shop_name,
              s.shopkeeper_name,
              s.photo AS shop_photo,
              s.phone,
              s.categories,
              s.address,
              s.payments,
              s.have_deliverymen,
              s.deli_fees_method,
              s.total_orders,
              s.open_shop,
              s.location,
              s.blocks AS shop_blocks
            FROM menu m
            INNER JOIN shops s
              ON s.id = m.shop_id
            WHERE s.permission = 'approved'
              AND s.blocks IN (${placeholders})
            ORDER BY m.created_at DESC
          `;

          db.query(sql, blocks, (err, menus) => {

            if (err) {
              console.error("Menu fetch error:", err);

              return sendJson(500, {
                success: false,
                message: "Menu fetch error"
              });
            }

            if (!menus.length) {
              return sendJson(200, {
                shops: []
              });
            }

            const shopMap = {};

            let pending = menus.length;

            menus.forEach(menu => {

              // --------------------------------------------------
              // Related Menu IDs
              // --------------------------------------------------

              let relateMenuIds = [];

              try {
                relateMenuIds = Array.isArray(menu.relate_menu)
                  ? menu.relate_menu
                  : JSON.parse(
                      menu.relate_menu || "[]"
                    );
              } catch {
                relateMenuIds = [];
              }

              // --------------------------------------------------
              // Related Ingredient IDs
              // --------------------------------------------------

              let relateIngredientsIds = [];

              try {
                relateIngredientsIds =
                  Array.isArray(menu.relate_ingredients)
                    ? menu.relate_ingredients
                    : JSON.parse(
                        menu.relate_ingredients || "[]"
                      );
              } catch {
                relateIngredientsIds = [];
              }

              // --------------------------------------------------
              // Related menus
              // --------------------------------------------------

              const menuPromise = new Promise(resolve => {

                if (!relateMenuIds.length) {
                  return resolve([]);
                }

                const relatedPlaceholders = relateMenuIds
                  .map(() => "?")
                  .join(",");

                db.query(
                  `
                  SELECT
                    id,
                    name,
                    prices,
                    category,
                    photo
                  FROM menu
                  WHERE id IN (${relatedPlaceholders})
                  `,
                  relateMenuIds,
                  (err, rows) => {

                    if (err) {
                      console.error(
                        "Related menu error:",
                        err
                      );

                      return resolve([]);
                    }

                    resolve(
                      rows.map(r => ({
                        id: r.id,
                        name: r.name,
                        prices: parseJson(
                          r.prices,
                          null
                        ),
                        category:
                          categoryMap[r.category] ||
                          r.category,
                        photo: r.photo
                      }))
                    );

                  }
                );

              });

              // --------------------------------------------------
              // Related ingredients
              // --------------------------------------------------

              const ingredientPromise =
                new Promise(resolve => {

                  if (!relateIngredientsIds.length) {
                    return resolve([]);
                  }

                  const ingredientPlaceholders =
                    relateIngredientsIds
                      .map(() => "?")
                      .join(",");

                  db.query(
                    `
                    SELECT
                      id,
                      name,
                      photo,
                      prices
                    FROM ingredients
                    WHERE id IN (${ingredientPlaceholders})
                    `,
                    relateIngredientsIds,
                    (err, rows) => {

                      if (err) {
                        console.error(
                          "Related ingredients error:",
                          err
                        );

                        return resolve([]);
                      }

                      resolve(
                        rows.map(i => ({
                          id: i.id,
                          name: i.name,
                          photo: i.photo,
                          prices: parseJson(
                            i.prices,
                            null
                          )
                        }))
                      );

                    }
                  );

                });

              // --------------------------------------------------
              // Wait for related data
              // --------------------------------------------------

              Promise.all([
                menuPromise,
                ingredientPromise
              ])
                .then(
                  ([
                    relatedMenus,
                    relatedIngredients
                  ]) => {

                    // --------------------------------------------------
                    // Create shop group
                    // --------------------------------------------------

                    if (!shopMap[menu.shop_id]) {

                      shopMap[menu.shop_id] = {

                        shop: {
                          id: menu.shop_id,

                          shop_name:
                            menu.shop_name,

                          shopkeeper_name:
                            menu.shopkeeper_name,

                          photo:
                            menu.shop_photo,

                          phone:
                            menu.phone,

                          categories:
                            parseJson(
                              menu.categories,
                              []
                            ),

                          address:
                            menu.address,

                          payments:
                            parseJson(
                              menu.payments,
                              []
                            ),

                          have_deliverymen:
                            menu.have_deliverymen,

                          deli_fees_method:
                            menu.deli_fees_method,

                          open_shop:
                            menu.open_shop,

                          location:
                            menu.location,

                          blocks:
                            menu.shop_blocks

                        },

                        menus: []

                      };

                    }

                    // --------------------------------------------------
                    // Add menu
                    // --------------------------------------------------

                    shopMap[
                      menu.shop_id
                    ].menus.push({

                      id:
                        menu.id,

                      shop_id:
                        menu.shop_id,

                      shop_name:
                        menu.shop_name,

                      name:
                        menu.name,

                      prices:
                        parseJson(
                          menu.prices,
                          null
                        ),

                      category_id:
                        menu.category,

                      category:
                        categoryMap[
                          menu.category
                        ] || menu.category,

                      photo:
                        menu.photo,

                      description:
                        menu.description,

                      complete_order:
                        menu.complete_order,

                      rating:
                        menu.rating,

                      rating_count:
                        menu.rating_count,

                      open_deli:
                        openDeli,

                      open_shop:
                        menu.open_shop,

                      open_menu:
                        menu.open_menu,

                      shop_location:
                        menu.location,

                      created_at:
                        menu.created_at,

                      get_months:
                        parseJson(
                          menu.get_months,
                          ["All months"]
                        ),

                      relate_menu:
                        relatedMenus,

                      relate_ingredients:
                        relatedIngredients

                    });

                    pending--;

                    // --------------------------------------------------
                    // All menus finished
                    // --------------------------------------------------

                    if (pending === 0) {

                      return sendJson(200, {
                        shops:
                          Object.values(shopMap)
                      });

                    }

                  }
                )
                .catch(error => {

                  console.error(
                    "Menu processing error:",
                    error
                  );

                  pending--;

                  if (pending === 0) {
                    return sendJson(500, {
                      success: false,
                      message: "Menu processing error"
                    });
                  }

                });

            });

          });

        }
      );

    });
  }
}


module.exports = { 
    createMenu,
    updateMenu,
    updateMenuForWeb,
    deleteMenu,
    getMenuByShopId,
    countByShopId,
    getAllShopsWithMenus,
    getAllShopsWithMenusByCategories,
    openMenu,
    offMenu,
    newMenu,
    popularMenu,
    create_Main_Menu,
    get10MainMenu,
    getNearestMenu
};