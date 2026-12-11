import express from 'express';
import Database from 'better-sqlite3';

const app = express();

app.use(express.json());

app.get('/', (req, res) => {
  return res.status(200).send({'message': 'SHIPTIVITY API. Read documentation to see API docs'});
});

// We are keeping one connection alive for the rest of the life application for simplicity
const db = new Database('./clients.db');

// Don't forget to close connection when server gets terminated
const closeDb = () => {
  db.close();
  process.exit(0);
};
process.on('SIGTERM', closeDb);
process.on('SIGINT', closeDb);

/**
 * Validate id input
 * @param {any} id
 */
const validateId = (id) => {
  if (Number.isNaN(id)) {
    return {
      valid: false,
      messageObj: {
      'message': 'Invalid id provided.',
      'long_message': 'Id can only be integer.',
      },
    };
  }
  const client = db.prepare('select * from clients where id = ? limit 1').get(id);
  if (!client) {
    return {
      valid: false,
      messageObj: {
      'message': 'Invalid id provided.',
      'long_message': 'Cannot find client with that id.',
      },
    };
  }
  return {
    valid: true,
  };
}

/**
 * Validate priority input
 * @param {any} priority
 */
const validatePriority = (priority) => {
  if (Number.isNaN(priority) || priority < 1) {
    return {
      valid: false,
      messageObj: {
      'message': 'Invalid priority provided.',
      'long_message': 'Priority can only be positive integer.',
      },
    };
  }
  return {
    valid: true,
  }
}

/**
 * Get all of the clients. Optional filter 'status'
 * GET /api/v1/clients?status={status} - list all clients, optional parameter status: 'backlog' | 'in-progress' | 'complete'
 */
app.get('/api/v1/clients', (req, res) => {
  const status = req.query.status;
  if (status) {
    // status can only be either 'backlog' | 'in-progress' | 'complete'
    if (status !== 'backlog' && status !== 'in-progress' && status !== 'complete') {
      return res.status(400).send({
        'message': 'Invalid status provided.',
        'long_message': 'Status can only be one of the following: [backlog | in-progress | complete].',
      });
    }
    const clients = db.prepare('select * from clients where status = ?').all(status);
    return res.status(200).send(clients);
  }
  const statement = db.prepare('select * from clients');
  const clients = statement.all();
  return res.status(200).send(clients);
});

/**
 * Get a client based on the id provided.
 * GET /api/v1/clients/{client_id} - get client by id
 */
app.get('/api/v1/clients/:id', (req, res) => {
  const id = parseInt(req.params.id , 10);
  const { valid, messageObj } = validateId(id);
  if (!valid) {
    return res.status(400).send(messageObj);
  }
  return res.status(200).send(db.prepare('select * from clients where id = ?').get(id));
});

/**
 * Update client information based on the parameters provided.
 * When status is provided, the client status will be changed
 * When priority is provided, the client priority will be changed with the rest of the clients accordingly
 * Note that priority = 1 means it has the highest priority (should be on top of the swimlane).
 * No client on the same status should not have the same priority.
 * This API should return list of clients on success
 *
 * PUT /api/v1/clients/{client_id} - change the status of a client
 *    Data:
 *      status (optional): 'backlog' | 'in-progress' | 'complete',
 *      priority (optional): integer,
 *
 */
app.put('/api/v1/clients/:id', (req, res) => {
  const id = parseInt(req.params.id , 10);
  const { valid, messageObj } = validateId(id);
  if (!valid) {
    return res.status(400).send(messageObj);
  }

  let { status, priority } = req.body;
  let clients = db.prepare('select * from clients').all();
  const client = clients.find(client => client.id === id);

  /* ---------- Update code below ----------*/

  // Validate the new status, if one was sent
  if (status !== undefined && status !== 'backlog' && status !== 'in-progress' && status !== 'complete') {
    return res.status(400).send({
      'message': 'Invalid status provided.',
      'long_message': 'Status can only be one of the following: [backlog | in-progress | complete].',
    });
  }

  // Validate the new priority, if one was sent
  if (priority !== undefined) {
    priority = parseInt(priority, 10);
    const priorityCheck = validatePriority(priority);
    if (!priorityCheck.valid) {
      return res.status(400).send(priorityCheck.messageObj);
    }
  }

  const oldStatus = client.status;
  const newStatus = status || oldStatus;

  // Same swimlane and no new position: nothing to change
  if (newStatus === oldStatus && priority === undefined) {
    return res.status(200).send(clients);
  }

  const byPriority = (a, b) => a.priority - b.priority;

  // The lane the client leaves, without the client, in priority order
  const oldLane = clients
    .filter(c => c.status === oldStatus && c.id !== client.id)
    .sort(byPriority);

  // The lane the client joins, without the client, in priority order
  const newLane = newStatus === oldStatus
    ? oldLane
    : clients.filter(c => c.status === newStatus).sort(byPriority);

  // With no priority, the client goes to the bottom of the lane.
  // A priority past the end of the lane also puts it at the bottom.
  const position = priority === undefined
    ? newLane.length + 1
    : Math.min(priority, newLane.length + 1);
  newLane.splice(position - 1, 0, { ...client, status: newStatus });

  // Renumber both lanes 1..n and save every row whose status or priority changed
  const updateClient = db.prepare('update clients set status = ?, priority = ? where id = ?');
  const saveLane = (lane) => {
    lane.forEach((c, index) => {
      const original = clients.find(o => o.id === c.id);
      if (original.status !== c.status || original.priority !== index + 1) {
        updateClient.run(c.status, index + 1, c.id);
      }
    });
  };
  db.transaction(() => {
    if (newLane !== oldLane) {
      saveLane(oldLane);
    }
    saveLane(newLane);
  })();

  clients = db.prepare('select * from clients').all();

  return res.status(200).send(clients);
});

app.listen(3001);
console.log('app running on port ', 3001);
