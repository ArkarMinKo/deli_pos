const fs = require("fs");
const path = require("path");
const formidable = require("formidable");
const db = require("../db");

const UPLOAD_DIR = path.join(__dirname, "../announce_uploads");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR);


function createAnnouncements(req, res) {
  res.setHeader("Content-Type", "application/json");

  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }

  const form = new formidable.IncomingForm({
    multiples: true,
    uploadDir: UPLOAD_DIR,
    keepExtensions: true,
  });

  form.parse(req, (err, fields, files) => {
    if (err) {
      res.statusCode = 500;
      return res.end(
        JSON.stringify({
          success: false,
          error: err.message,
        }),
      );
    }

    const second = parseInt(fields.second || 0, 10);

    let uploadedImages = [];

    if (files.images) {
      const imageFiles = Array.isArray(files.images)
        ? files.images
        : [files.images];

      // Maximum 10 images
      if (imageFiles.length > 10) {
        imageFiles.forEach((file) => {
          if (file.filepath && fs.existsSync(file.filepath)) {
            fs.unlinkSync(file.filepath);
          }
        });

        res.statusCode = 400;

        return res.end(
          JSON.stringify({
            success: false,
            error: "Maximum 10 images allowed",
          }),
        );
      }

      uploadedImages = imageFiles.map((file) => path.basename(file.filepath));
    }

    db.query(
      "SELECT images FROM announcements WHERE id = 1",
      (selectErr, rows) => {
        if (selectErr) {
          return res.end(
            JSON.stringify({
              success: false,
              error: selectErr.message,
            }),
          );
        }

        if (rows.length > 0) {
          // Delete old images
          try {
            let oldImages = rows[0].images || [];

            if (typeof oldImages === "string") {
              oldImages = JSON.parse(oldImages || "[]");
            }

            oldImages.forEach((img) => {
              const imgPath = path.join(UPLOAD_DIR, img);

              if (fs.existsSync(imgPath)) {
                fs.unlinkSync(imgPath);
              }
            });
          } catch (_) {}

          db.query(
            "UPDATE announcements SET images = ?, second = ? WHERE id = 1",
            [JSON.stringify(uploadedImages), second],
            (updateErr) => {
              if (updateErr) {
                return res.end(
                  JSON.stringify({
                    success: false,
                    error: updateErr.message,
                  }),
                );
              }

              res.end(
                JSON.stringify({
                  success: true,
                  message: "Announcement updated",
                  images: uploadedImages,
                  second,
                }),
              );
            },
          );
        } else {
          db.query(
            "INSERT INTO announcements (id, images, second) VALUES (1, ?, ?)",
            [JSON.stringify(uploadedImages), second],
            (insertErr) => {
              if (insertErr) {
                return res.end(
                  JSON.stringify({
                    success: false,
                    error: insertErr.message,
                  }),
                );
              }

              res.end(
                JSON.stringify({
                  success: true,
                  message: "Announcement created",
                  images: uploadedImages,
                  second,
                }),
              );
            },
          );
        }
      },
    );
  });
}

function getAnnouncement(req, res) {
  res.setHeader("Content-Type", "application/json");

  db.query(
    "SELECT images, second FROM announcements WHERE id = 1",
    (err, rows) => {
      if (err) {
        res.statusCode = 500;

        return res.end(
          JSON.stringify({
            success: false,
            error: err.message,
          }),
        );
      }

      if (rows.length === 0) {
        return res.end(
          JSON.stringify({
            success: true,
            data: {
              images: [],
              second: 0,
            },
          }),
        );
      }

      let images = rows[0].images || [];

      // MySQL JSON may return string or array
      if (typeof images === "string") {
        try {
          images = JSON.parse(images);
        } catch (_) {
          images = [];
        }
      }

      res.end(
        JSON.stringify({
          success: true,
          data: {
            images: Array.isArray(images) ? images : [],
            second: rows[0].second || 0,
          },
        }),
      );
    },
  );
}

module.exports = {createAnnouncements, getAnnouncement};