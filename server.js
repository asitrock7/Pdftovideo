const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const pdfPoppler = require('pdf-poppler');
const ffmpeg = require('fluent-ffmpeg');

const app = express();
const PORT = process.env.PORT || 3000;

// Configuration
const UPLOAD_FOLDER = path.join(__dirname, 'uploads');
const OUTPUT_FOLDER = path.join(__dirname, 'outputs');

// Ensure directories exist
[UPLOAD_FOLDER, OUTPUT_FOLDER].forEach(dir => {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Setup Multer for PDF uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_FOLDER),
    filename: (req, file, cb) => cb(null, `${uuidv4()}_${file.originalname}`)
});
const upload = multer({ 
    storage, 
    fileFilter: (req, file, cb) => {
        if (file.mimetype === 'application/pdf') cb(null, true);
        else cb(new Error('Only PDFs are allowed.'));
    } 
});

// Frontend HTML embedded
const HTML_TEMPLATE = `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>PDF to Video Generator (Node.js)</title>
    <style>
        body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background: #f4f7f6; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; }
        .container { background: white; padding: 30px; border-radius: 10px; box-shadow: 0 4px 15px rgba(0,0,0,0.1); text-align: center; max-width: 400px; width: 100%; }
        h2 { color: #333; }
        input[type="file"] { margin: 20px 0; }
        button { background: #28a745; color: white; border: none; padding: 10px 20px; border-radius: 5px; cursor: pointer; font-size: 16px; width: 100%; }
        button:hover { background: #218838; }
        #loader { display: none; margin-top: 15px; color: #666; }
    </style>
</head>
<body>
    <div class="container">
        <h2>PDF to Video Maker</h2>
        <form id="uploadForm" action="/convert" method="post" enctype="multipart/form-data">
            <input type="file" name="pdf_file" accept=".pdf" required>
            <button type="submit" onclick="document.getElementById('loader').style.display='block'">Generate Video</button>
        </form>
        <div id="loader">Processing... This may take a minute.</div>
    </div>
</body>
</html>
`;

app.get('/', (req, res) => {
    res.send(HTML_TEMPLATE);
});

app.post('/convert', upload.single('pdf_file'), async (req, res) => {
    if (!req.file) return res.status(400).send("No valid PDF file uploaded.");

    const pdfPath = req.file.path;
    const jobId = path.basename(req.file.filename, path.extname(req.file.filename));
    const videoFilename = `${jobId}.mp4`;
    const videoPath = path.join(OUTPUT_FOLDER, videoFilename);

    try {
        // 1. Convert PDF to Images using Poppler
        let opts = {
            format: 'jpeg',
            out_dir: UPLOAD_FOLDER,
            out_prefix: jobId,
            page: null // null means all pages
        };

        await pdfPoppler.convert(pdfPath, opts);

        // 2. Rename images to a strict sequential format for FFmpeg (e.g., frame-001.jpg)
        const files = fs.readdirSync(UPLOAD_FOLDER).filter(f => f.startsWith(jobId) && f.endsWith('.jpg'));
        
        // Sort files by the page number appended by pdf-poppler
        files.sort((a, b) => {
            const numA = parseInt(a.match(/-(\d+)\.jpg$/)[1]);
            const numB = parseInt(b.match(/-(\d+)\.jpg$/)[1]);
            return numA - numB;
        });

        const imagePrefix = `${jobId}_frame_`;
        files.forEach((file, index) => {
            const seqNumber = String(index + 1).padStart(3, '0');
            const newName = `${imagePrefix}${seqNumber}.jpg`;
            fs.renameSync(path.join(UPLOAD_FOLDER, file), path.join(UPLOAD_FOLDER, newName));
        });

        const ffmpegInputPattern = path.join(UPLOAD_FOLDER, `${imagePrefix}%03d.jpg`);

        // 3. Compile images into Video (3 seconds per frame)
        await new Promise((resolve, reject) => {
            ffmpeg()
                .input(ffmpegInputPattern)
                .inputOptions(['-framerate 1/3']) // 3 seconds per image
                .outputOptions([
                    '-c:v libx264',
                    '-pix_fmt yuv420p',
                    '-preset ultrafast'
                ])
                .save(videoPath)
                .on('end', resolve)
                .on('error', reject);
        });

        // 4. Send the video file to the user
        res.download(videoPath, `converted_${req.file.originalname.replace('.pdf', '.mp4')}`, (err) => {
            // Cleanup files after download completes
            fs.unlinkSync(pdfPath);
            fs.unlinkSync(videoPath);
            const remainingImages = fs.readdirSync(UPLOAD_FOLDER).filter(f => f.startsWith(imagePrefix));
            remainingImages.forEach(img => fs.unlinkSync(path.join(UPLOAD_FOLDER, img)));
        });

    } catch (error) {
        console.error(error);
        res.status(500).send(`An error occurred: ${error.message}`);
    }
});

app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});
