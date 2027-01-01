# อย่าไปเชื่อนะไอ่นี่มันขี้โม้

## ลองในเครื่อง
ต้องมี Node.js 18 ขึ้นไป

    npm install
    npm start

เปิด http://localhost:3000 (ลองคนเดียวได้ โดยเปิดหลายแท็บแล้วใส่คนละชื่อ)

## ขึ้น Render
สร้าง Web Service จาก repo นี้ แล้วตั้ง

- Build Command: `npm install`
- Start Command: `npm start`

ใช้ 1 instance เท่านั้น เพราะห้องกับรูปเก็บในหน่วยความจำ ถ้าเซิร์ฟเวอร์รีสตาร์ต ห้องที่เล่นค้างจะหาย

## แก้ตรงไหน
- `server.js` กติกา แต้ม เวลา จำนวนคน
- `public/app.js` ข้อความและหน้าจอ
- `public/style.css` สี ฟอนต์ ขนาดการ์ด
- `public/img/` ฉากหลังและผ้าคลุม
