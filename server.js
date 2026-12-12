import 'dotenv/config';
import app from './src/app.js';

const PORT = Number(process.env.PORT) || 5000;

app.listen(PORT, () => {
  console.log(`AI Video Generator backend running on http://localhost:${PORT}`);
});
