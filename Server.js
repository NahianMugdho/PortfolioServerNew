const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

// ─────────────────────────────────────────────
// DB CONNECTION
// ─────────────────────────────────────────────
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017';
const DB_NAME = process.env.DB_NAME || 'mydb';

let db;
let tokenBlacklist = [];

MongoClient.connect(MONGO_URI)
  .then(client => {
    db = client.db(DB_NAME);
    console.log(`Connected to MongoDB: ${DB_NAME}`);

    const PORT = process.env.PORT || 5000;
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Server running on port ${PORT}`);
    });
  })
  .catch(err => {
    console.error('MongoDB connection failed:', err);
    process.exit(1);
  });


// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────

// Convert string id to ObjectId safely
const toObjectId = (id) => {
  try { return new ObjectId(id); }
  catch { return null; }
};

// JWT Auth Middleware
const authenticate = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  if (!authHeader) return res.status(401).json({ message: 'No token provided' });

  const token = authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ message: 'Invalid token format' });

  if (tokenBlacklist.includes(token))
    return res.status(401).json({ message: 'Token expired or logged out' });

  jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
    if (err) return res.status(403).json({ message: 'Failed to authenticate token' });
    req.user = decoded;
    next();
  });
};

// Strip password from user object before sending
const sanitizeUser = (user) => {
  if (!user) return null;
  const { password, ...rest } = user;
  return rest;
};


// ─────────────────────────────────────────────
// ROOT
// ─────────────────────────────────────────────
app.get('/', (req, res) => res.send('API is running...'));


// ═════════════════════════════════════════════
// USER ROUTES   /users
// ═════════════════════════════════════════════

// GET all users
app.get('/users', authenticate, async (req, res) => {
  try {
    const users = await db.collection('users').find({}, { projection: { password: 0 } }).toArray();
    res.json(users);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET user by id
app.get('/users/:id', authenticate, async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const user = await db.collection('users').findOne({ _id }, { projection: { password: 0 } });
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json(user);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST create user
app.post('/users', async (req, res) => {
  try {
    const { fullname, email, password, role, whatsapp, Phone, photo, github, expertise, CV } = req.body;
    if (!fullname || !email || !password) return res.status(400).json({ message: 'fullname, email, password required' });

    const exists = await db.collection('users').findOne({ email });
    if (exists) return res.status(409).json({ message: 'Email already in use' });

    const hashed = bcrypt.hashSync(password, 10);
    const result = await db.collection('users').insertOne({
      fullname, email, password: hashed,
      role: role || 'user',
      whatsapp, Phone, photo, github, expertise, CV,
      createdAt: new Date()
    });
    res.status(201).json({ message: 'User created', id: result.insertedId });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PUT update user
app.put('/users/:id', authenticate, async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const { fullname, email, password, role, whatsapp, Phone, photo, github, expertise, CV } = req.body;
    const updateFields = {};

    if (fullname   !== undefined) updateFields.fullname   = fullname;
    if (email      !== undefined) updateFields.email      = email;
    if (role       !== undefined) updateFields.role       = role;
    if (whatsapp   !== undefined) updateFields.whatsapp   = whatsapp;
    if (Phone      !== undefined) updateFields.Phone      = Phone;
    if (photo      !== undefined) updateFields.photo      = photo;
    if (github     !== undefined) updateFields.github     = github;
    if (expertise  !== undefined) updateFields.expertise  = expertise;
    if (CV         !== undefined) updateFields.CV         = CV;
    if (password)                 updateFields.password   = bcrypt.hashSync(password, 10);

    if (Object.keys(updateFields).length === 0)
      return res.status(400).json({ message: 'No fields to update' });

    updateFields.updatedAt = new Date();

    const result = await db.collection('users').updateOne({ _id }, { $set: updateFields });
    if (result.matchedCount === 0) return res.status(404).json({ message: 'User not found' });
    res.json({ message: 'User updated successfully' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// DELETE user
app.delete('/users/:id', authenticate, async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const result = await db.collection('users').deleteOne({ _id });
    if (result.deletedCount === 0) return res.status(404).json({ message: 'User not found' });
    res.json({ message: 'User deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST login
app.post('/users/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ message: 'email and password required' });

    const user = await db.collection('users').findOne({ email });
    if (!user) return res.status(401).json({ message: 'Invalid credentials' });

    const match = bcrypt.compareSync(password, user.password);
    if (!match) return res.status(401).json({ message: 'Invalid credentials' });

    const token = jwt.sign(
      { id: user._id.toString(), email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      token,
      user: { id: user._id, fullname: user.fullname, email: user.email, role: user.role }
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST logout
app.post('/users/logout', authenticate, (req, res) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(400).json({ message: 'Token missing' });
  tokenBlacklist.push(token);
  res.json({ message: 'Logout successful' });
});


// ═════════════════════════════════════════════
// PROJECT ROUTES   /projects
// ═════════════════════════════════════════════

// GET all projects
app.get('/projects', async (req, res) => {
  try {
    const projects = await db.collection('projects').find().toArray();
    res.json(projects);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET project by id
app.get('/projects/:id', async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const project = await db.collection('projects').findOne({ _id });
    if (!project) return res.status(404).json({ message: 'Project not found' });
    res.json(project);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST create project
app.post('/projects', authenticate, async (req, res) => {
  try {
    const { users_id, title, description, status, start_date, end_date, image, type, topics } = req.body;
    const result = await db.collection('projects').insertOne({
      users_id, title, description, status,
      start_date, end_date, image, type, topics,
      createdAt: new Date()
    });
    res.status(201).json({ message: 'Project created', id: result.insertedId });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PUT update project
app.put('/projects/:id', authenticate, async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const updateFields = {};
    const allowed = ['users_id', 'title', 'description', 'status', 'start_date', 'end_date', 'image', 'type', 'topics'];
    allowed.forEach(key => { if (req.body[key] !== undefined) updateFields[key] = req.body[key]; });

    if (Object.keys(updateFields).length === 0)
      return res.status(400).json({ message: 'No fields to update' });

    updateFields.updatedAt = new Date();

    const result = await db.collection('projects').updateOne({ _id }, { $set: updateFields });
    if (result.matchedCount === 0) return res.status(404).json({ message: 'Project not found' });
    res.json({ message: 'Project updated' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// DELETE project
app.delete('/projects/:id', authenticate, async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const result = await db.collection('projects').deleteOne({ _id });
    if (result.deletedCount === 0) return res.status(404).json({ message: 'Project not found' });
    res.json({ message: 'Project deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


// ═════════════════════════════════════════════
// BLOG ROUTES   /blogs
// ═════════════════════════════════════════════

// GET all blogs
app.get('/blogs', async (req, res) => {
  try {
    const blogs = await db.collection('blogs').find().toArray();
    res.json(blogs);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET blog by id
app.get('/blogs/:id', async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const blog = await db.collection('blogs').findOne({ _id });
    if (!blog) return res.status(404).json({ message: 'Not found' });
    res.json(blog);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST create blog
app.post('/blogs', authenticate, async (req, res) => {
  try {
    const { users_id, title, content, image_link, published_date } = req.body;
    const result = await db.collection('blogs').insertOne({
      users_id, title, content, image_link,
      published_date: published_date || new Date(),
      createdAt: new Date()
    });
    res.status(201).json({ id: result.insertedId });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PUT update blog
app.put('/blogs/:id', authenticate, async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const updateFields = {};
    const allowed = ['users_id', 'title', 'content', 'image_link', 'published_date'];
    allowed.forEach(key => { if (req.body[key] !== undefined) updateFields[key] = req.body[key]; });

    if (Object.keys(updateFields).length === 0)
      return res.status(400).json({ message: 'No fields to update' });

    updateFields.updatedAt = new Date();

    const result = await db.collection('blogs').updateOne({ _id }, { $set: updateFields });
    if (result.matchedCount === 0) return res.status(404).json({ message: 'Not found' });
    res.json({ message: 'Updated' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// DELETE blog
app.delete('/blogs/:id', authenticate, async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const result = await db.collection('blogs').deleteOne({ _id });
    if (result.deletedCount === 0) return res.status(404).json({ message: 'Not found' });
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


// ═════════════════════════════════════════════
// TEAM MEMBER ROUTES   /team-members
// ═════════════════════════════════════════════

// GET all team members
app.get('/team-members', async (req, res) => {
  try {
    const members = await db.collection('team_member').find().toArray();
    res.json(members);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// GET team member by id
app.get('/team-members/:id', async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const member = await db.collection('team_member').findOne({ _id });
    if (!member) return res.status(404).json({ message: 'Not found' });
    res.json(member);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// POST create team member
app.post('/team-members', authenticate, async (req, res) => {
  try {
    const { project_id, name, designation, email } = req.body;
    const result = await db.collection('team_member').insertOne({
      project_id, name, designation, email,
      createdAt: new Date()
    });
    res.status(201).json({ id: result.insertedId });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// PUT update team member
app.put('/team-members/:id', authenticate, async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const updateFields = {};
    const allowed = ['project_id', 'name', 'designation', 'email'];
    allowed.forEach(key => { if (req.body[key] !== undefined) updateFields[key] = req.body[key]; });

    if (Object.keys(updateFields).length === 0)
      return res.status(400).json({ message: 'No fields to update' });

    updateFields.updatedAt = new Date();

    const result = await db.collection('team_member').updateOne({ _id }, { $set: updateFields });
    if (result.matchedCount === 0) return res.status(404).json({ message: 'Not found' });
    res.json({ message: 'Updated' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// DELETE team member
app.delete('/team-members/:id', authenticate, async (req, res) => {
  try {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).json({ message: 'Invalid ID' });

    const result = await db.collection('team_member').deleteOne({ _id });
    if (result.deletedCount === 0) return res.status(404).json({ message: 'Not found' });
    res.json({ message: 'Deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});