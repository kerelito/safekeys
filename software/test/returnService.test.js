const test = require("node:test");
const assert = require("node:assert/strict");
const { ReturnSession, DeviceCommand, RfidItem, Locker } = require("../server/models");
const { lockerService } = require("../server/services/lockerService");

function fakeSession() {
  const session = {
    sessionId: "demo-session",
    itemId: "demo-item",
    itemName: "Klucz demonstracyjny",
    tagUid: "9A644335",
    assignedLocker: 2,
    status: "IN_PROGRESS",
    startedAt: new Date(),
    expiresAt: new Date(Date.now() + 60000),
    detectedUid: null,
    detectedLocker: null,
    doorClosed: false,
    diagnostics: {},
    save: async () => session,
    toObject: () => ({ ...session })
  };
  return session;
}

test("device progress completes only after correct tag remains and door closes", async () => {
  const session = fakeSession();
  const originalFindOne = ReturnSession.findOne;
  const originalComplete = lockerService.completeReturnSession;
  const originalLog = lockerService.createReturnLog;
  const originalEmit = lockerService.emitReturnSession;
  const originalFail = lockerService.failReturnSession;
  let completed = 0;
  let doorClosedLogs = 0;
  try {
    ReturnSession.findOne = async () => session;
    lockerService.completeReturnSession = async () => { completed += 1; return { status: "COMPLETED" }; };
    lockerService.createReturnLog = async event => { if (event === "RETURN_DOOR_CLOSED") doorClosedLogs += 1; };
    lockerService.emitReturnSession = () => {};
    lockerService.failReturnSession = async (_, reason) => { throw new Error(`unexpected return failure: ${reason}`); };

    await lockerService.handleReturnProgress({ sessionId: session.sessionId, locker: 2, event: "item_detected", uid: session.tagUid, doorClosed: false });
    assert.equal(completed, 0);
    await lockerService.handleReturnProgress({ sessionId: session.sessionId, locker: 2, event: "item_removed", doorClosed: false });
    await lockerService.handleReturnProgress({ sessionId: session.sessionId, locker: 2, event: "door_closed", doorClosed: true });
    assert.equal(completed, 0);
    await lockerService.handleReturnProgress({ sessionId: session.sessionId, locker: 2, event: "item_detected", uid: session.tagUid, doorClosed: true });
    assert.equal(completed, 1);
    assert.equal(doorClosedLogs, 1);
  } finally {
    ReturnSession.findOne = originalFindOne;
    lockerService.completeReturnSession = originalComplete;
    lockerService.createReturnLog = originalLog;
    lockerService.emitReturnSession = originalEmit;
    lockerService.failReturnSession = originalFail;
  }
});

test("cancelled return restores checked-out item and invalidates undelivered unlock", async () => {
  const session = fakeSession();
  session.commandId = "demo-command";
  const originalFindOne = ReturnSession.findOne;
  const originalUpdateOne = DeviceCommand.updateOne;
  const originalUpdateItem = lockerService.updateRfidItemState;
  const originalLog = lockerService.createReturnLog;
  const originalAction = lockerService.createRemoteAction;
  const originalEmit = lockerService.emitReturnSession;
  let itemPatch;
  let commandUpdate;
  try {
    ReturnSession.findOne = async () => session;
    DeviceCommand.updateOne = async (...args) => { commandUpdate = args; };
    lockerService.updateRfidItemState = async (_, patch) => { itemPatch = patch; };
    lockerService.createReturnLog = async () => {};
    lockerService.createRemoteAction = async () => ({ id: "demo-cancel" });
    lockerService.emitReturnSession = () => {};

    await lockerService.cancelReturnSession(session.sessionId);
    assert.equal(session.status, "CANCELLED");
    assert.equal(itemPatch.status, "CHECKED_OUT");
    assert.equal(commandUpdate[1].$set.status, "failed");
  } finally {
    ReturnSession.findOne = originalFindOne;
    DeviceCommand.updateOne = originalUpdateOne;
    lockerService.updateRfidItemState = originalUpdateItem;
    lockerService.createReturnLog = originalLog;
    lockerService.createRemoteAction = originalAction;
    lockerService.emitReturnSession = originalEmit;
  }
});

test("observed key without active return remains unconfirmed", async () => {
  const originalFindItem = RfidItem.findOne;
  const originalFindSession = lockerService.findActiveReturnSessionForLocker;
  const originalUpdateItem = lockerService.updateRfidItemState;
  const originalLog = lockerService.createLog;
  let itemPatch;
  let loggedEvent;
  try {
    RfidItem.findOne = async () => ({
      _id: "demo-item",
      tagId: "9A644335",
      name: "Klucz demonstracyjny",
      itemType: "brelok",
      assignedLocker: 2,
      status: "CHECKED_OUT"
    });
    lockerService.findActiveReturnSessionForLocker = async () => null;
    lockerService.updateRfidItemState = async (_, patch) => { itemPatch = patch; };
    lockerService.createLog = async payload => { loggedEvent = payload.event; };

    await lockerService.processReturnLockerObservation({ locker: 2, hasTag: true, tagId: "9A644335", isDoorClosed: true });
    assert.equal(itemPatch.status, "CONFLICT");
    assert.equal(itemPatch.conflictReason, "unconfirmed_return");
    assert.equal(loggedEvent, "RETURN_UNCONFIRMED");
  } finally {
    RfidItem.findOne = originalFindItem;
    lockerService.findActiveReturnSessionForLocker = originalFindSession;
    lockerService.updateRfidItemState = originalUpdateItem;
    lockerService.createLog = originalLog;
  }
});

test("delivery omits a command invalidated after selection", async () => {
  const originalUpdate = DeviceCommand.findOneAndUpdate;
  const delivered = [];
  try {
    DeviceCommand.findOneAndUpdate = async query => query._id === "expired"
      ? null
      : { _id: query._id, type: "OPEN_LOCKER", locker: 1, status: "delivered", deliveryCount: 1 };
    const onUpdate = action => delivered.push(action);
    lockerService.on("remote-action-updated", onUpdate);
    try {
      const result = await lockerService.markRemoteActionsDelivered([{ id: "expired" }, { id: "active" }]);
      assert.deepEqual(result.map(action => String(action._id)), ["active"]);
      assert.deepEqual(delivered.map(action => action.id), ["active"]);
    } finally {
      lockerService.off("remote-action-updated", onUpdate);
    }
  } finally {
    DeviceCommand.findOneAndUpdate = originalUpdate;
  }
});

test("ambiguous RFID UID never grants access or starts a return", async () => {
  const originalResolve = lockerService.resolveRfidAccess;
  const originalLog = lockerService.createLog;
  let event;
  try {
    lockerService.resolveRfidAccess = async () => ({
      valid: true,
      isMaster: false,
      user: { tagId: "9A644335", allowedLockers: [1] },
      item: { itemKnown: true, tagId: "9A644335", itemType: "brelok" },
      allowedLockers: [1]
    });
    lockerService.createLog = async payload => { event = payload.event; };
    const result = await lockerService.verifyRfidTag("9A644335");
    assert.equal(result.valid, false);
    assert.equal(result.returnStarted, false);
    assert.deepEqual(result.allowedLockers, []);
    assert.equal(event, "RFID_UID_CONFLICT");
  } finally {
    lockerService.resolveRfidAccess = originalResolve;
    lockerService.createLog = originalLog;
  }
});

test("configured return timeout matches database expiry and device command", async () => {
  const originals = {
    getDeviceConfig: lockerService.getDeviceConfig,
    findActiveReturnSessionForItem: lockerService.findActiveReturnSessionForItem,
    findActiveReturnSessionForLocker: lockerService.findActiveReturnSessionForLocker,
    updateRfidItemState: lockerService.updateRfidItemState,
    createRemoteAction: lockerService.createRemoteAction,
    createReturnLog: lockerService.createReturnLog,
    emitReturnSession: lockerService.emitReturnSession,
    findLocker: Locker.findOne,
    createSession: ReturnSession.create
  };
  let storedSession;
  let commandPayload;
  try {
    lockerService.getDeviceConfig = async () => ({ config: { returnSessionTimeoutMs: 90000 } });
    lockerService.findActiveReturnSessionForItem = async () => null;
    lockerService.findActiveReturnSessionForLocker = async () => null;
    lockerService.updateRfidItemState = async () => {};
    lockerService.createRemoteAction = async (_, __, context) => {
      commandPayload = context.payload;
      return { id: "demo-command" };
    };
    lockerService.createReturnLog = async () => {};
    lockerService.emitReturnSession = () => {};
    Locker.findOne = () => ({ lean: async () => null });
    ReturnSession.create = async data => {
      storedSession = { ...data, save: async () => {} };
      return storedSession;
    };

    await lockerService.createReturnSession({
      _id: "507f191e810c19729de860ea",
      name: "Klucz demonstracyjny",
      tagId: "9A644335"
    }, 2);
    assert.equal(storedSession.expiresAt.getTime() - storedSession.startedAt.getTime(), 90000);
    assert.equal(commandPayload.timeoutMs, 90000);
    assert.equal(commandPayload.requireDoorSensor, true);
    assert.equal(commandPayload.holdLockUntilCompleted, false);
  } finally {
    lockerService.getDeviceConfig = originals.getDeviceConfig;
    lockerService.findActiveReturnSessionForItem = originals.findActiveReturnSessionForItem;
    lockerService.findActiveReturnSessionForLocker = originals.findActiveReturnSessionForLocker;
    lockerService.updateRfidItemState = originals.updateRfidItemState;
    lockerService.createRemoteAction = originals.createRemoteAction;
    lockerService.createReturnLog = originals.createReturnLog;
    lockerService.emitReturnSession = originals.emitReturnSession;
    Locker.findOne = originals.findLocker;
    ReturnSession.create = originals.createSession;
  }
});
