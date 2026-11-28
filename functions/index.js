const {
    onCall,
    HttpsError
} = require("firebase-functions/v2/https");

const {
    onDocumentCreated,
    onDocumentUpdated
} = require("firebase-functions/v2/firestore");

const {
    initializeApp
} = require("firebase-admin/app");

const {
    getAuth
} = require("firebase-admin/auth");

const {
    getFirestore,
    FieldValue
} = require("firebase-admin/firestore");


// ======================================================
// FIREBASE ADMIN INITIALIZATION
// ======================================================

initializeApp();

const db = getFirestore();
const auth = getAuth();


// ======================================================
// CONSTANTS
// ======================================================

const BOOTSTRAP_ADMIN_EMAIL =
    "nightfalldevils@gmail.com";


// ======================================================
// HELPER FUNCTIONS
// ======================================================

function normalizeEmail(email) {

    return String(email || "")
        .trim()
        .toLowerCase();

}


function normalizeRole(role) {

    return String(role || "Member")
        .trim();

}


function isAdminRole(role) {

    const normalized =
        normalizeRole(role).toLowerCase();

    return (
        normalized === "admin" ||
        normalized === "super admin" ||
        normalized === "founder"
    );

}


function shouldDisableAuth(status) {

    const normalized =
        String(status || "")
            .trim()
            .toLowerCase();

    return (
        normalized === "rejected" ||
        normalized === "inactive" ||
        normalized === "suspended" ||
        normalized === "disabled"
    );

}


function callerIsAdmin(request) {

    return (
        request &&
        request.auth &&
        request.auth.token &&
        request.auth.token.admin === true
    );

}


// ======================================================
// 1. CREATE MEMBER ACCOUNT
//
// Called by admin/members.html
//
// Creates:
// Firebase Authentication account
// members/{memberId}
// users/{uid}
//
// Password is NEVER stored in Firestore.
// ======================================================

exports.createMemberAccount =
    onCall(
        async (request) => {

            try {

                // ------------------------------------------
                // CHECK ADMIN
                // ------------------------------------------

                if (!callerIsAdmin(request)) {

                    throw new HttpsError(
                        "permission-denied",
                        "Administrator permission is required."
                    );

                }


                const data =
                    request.data || {};


                // ------------------------------------------
                // GET DATA
                // ------------------------------------------

                const displayName =
                    String(
                        data.displayName || ""
                    ).trim();

                const tiktokUsername =
                    String(
                        data.tiktokUsername || ""
                    ).trim();

                const memberCode =
                    String(
                        data.memberCode || ""
                    ).trim();

                const role =
                    normalizeRole(
                        data.role || "Member"
                    );

                const email =
                    normalizeEmail(
                        data.email
                    );

                const password =
                    String(
                        data.password || ""
                    );

                const photoURL =
                    String(
                        data.photoURL || ""
                    ).trim();

                const active =
                    data.active !== false;


                // ------------------------------------------
                // VALIDATION
                // ------------------------------------------

                if (!displayName) {

                    throw new HttpsError(
                        "invalid-argument",
                        "Member display name is required."
                    );

                }


                if (!email) {

                    throw new HttpsError(
                        "invalid-argument",
                        "Member email is required."
                    );

                }


                if (!email.includes("@")) {

                    throw new HttpsError(
                        "invalid-argument",
                        "Please provide a valid email address."
                    );

                }


                if (password.length < 6) {

                    throw new HttpsError(
                        "invalid-argument",
                        "Password must contain at least 6 characters."
                    );

                }


                // ------------------------------------------
                // CHECK EXISTING AUTH USER
                // ------------------------------------------

                let userRecord = null;

                try {

                    userRecord =
                        await auth.getUserByEmail(
                            email
                        );

                } catch (error) {

                    if (
                        error.code !==
                        "auth/user-not-found"
                    ) {

                        throw error;

                    }

                }


                // ------------------------------------------
                // CREATE AUTH USER
                // ------------------------------------------

                if (!userRecord) {

                    userRecord =
                        await auth.createUser(
                            {
                                email:
                                    email,

                                password:
                                    password,

                                emailVerified:
                                    false,

                                disabled:
                                    !active,

                                displayName:
                                    displayName ||
                                    tiktokUsername ||
                                    "NIGHTFALL DEVILS Member"
                            }
                        );

                } else {

                    // Existing Auth account

                    await auth.updateUser(
                        userRecord.uid,
                        {
                            email:
                                email,

                            password:
                                password,

                            displayName:
                                displayName ||
                                tiktokUsername ||
                                "NIGHTFALL DEVILS Member",

                            disabled:
                                !active
                        }
                    );

                }


                // ------------------------------------------
                // CUSTOM CLAIMS
                // ------------------------------------------

                const admin =
                    isAdminRole(role);


                await auth.setCustomUserClaims(
                    userRecord.uid,
                    {
                        role:
                            role,

                        admin:
                            admin,

                        memberId:
                            null
                    }
                );


                // ------------------------------------------
                // CREATE MEMBER DOCUMENT
                // ------------------------------------------

                const memberRef =
                    db
                        .collection("members")
                        .doc();


                const memberId =
                    memberRef.id;


                await auth.setCustomUserClaims(
                    userRecord.uid,
                    {
                        role:
                            role,

                        admin:
                            admin,

                        memberId:
                            memberId
                    }
                );


                await memberRef.set(
                    {
                        uid:
                            userRecord.uid,

                        displayName:
                            displayName,

                        tiktokUsername:
                            tiktokUsername,

                        memberCode:
                            memberCode,

                        role:
                            role,

                        email:
                            email,

                        authEmail:
                            email,

                        photoURL:
                            photoURL,

                        active:
                            active,

                        status:
                            active
                                ? "active"
                                : "inactive",

                        authStatus:
                            "active",

                        authCreatedAt:
                            FieldValue.serverTimestamp(),

                        createdAt:
                            FieldValue.serverTimestamp(),

                        updatedAt:
                            FieldValue.serverTimestamp()
                    }
                );


                // ------------------------------------------
                // CREATE USERS DOCUMENT
                // ------------------------------------------

                await db
                    .collection("users")
                    .doc(userRecord.uid)
                    .set(
                        {
                            uid:
                                userRecord.uid,

                            email:
                                email,

                            displayName:
                                displayName,

                            role:
                                role,

                            admin:
                                admin,

                            memberId:
                                memberId,

                            active:
                                active,

                            photoURL:
                                photoURL,

                            updatedAt:
                                FieldValue.serverTimestamp()
                        },
                        {
                            merge:
                                true
                        }
                    );


                // ------------------------------------------
                // SUCCESS
                // ------------------------------------------

                console.log(
                    `Member account created: ${email}`
                );


                return {

                    success:
                        true,

                    uid:
                        userRecord.uid,

                    memberId:
                        memberId,

                    email:
                        email,

                    role:
                        role,

                    admin:
                        admin,

                    message:
                        "Member account successfully created."
                };


            } catch (error) {

                console.error(
                    "createMemberAccount ERROR:",
                    error
                );


                if (
                    error instanceof HttpsError
                ) {

                    throw error;

                }


                if (
                    error.code ===
                    "auth/email-already-exists"
                ) {

                    throw new HttpsError(
                        "already-exists",
                        "This email address is already registered."
                    );

                }


                if (
                    error.code ===
                    "auth/invalid-password"
                ) {

                    throw new HttpsError(
                        "invalid-argument",
                        "Password must contain at least 6 characters."
                    );

                }


                throw new HttpsError(
                    "internal",
                    error.message ||
                    "Unable to create member account."
                );

            }

        }
    );


// ======================================================
// 2. BOOTSTRAP ADMIN
//
// ONE-TIME INITIAL ADMIN SETUP
//
// Authorized email:
// nightfalldevils@gmail.com
//
// This function does NOT require admin:true because
// this function exists specifically to create the
// FIRST administrator permission.
// ======================================================

exports.bootstrapAdmin =
    onCall(
        async (request) => {

            try {

                console.log(
                    "===================================="
                );

                console.log(
                    "BOOTSTRAP ADMIN STARTED"
                );

                console.log(
                    "===================================="
                );


                // ------------------------------------------
                // AUTHENTICATION CHECK
                // ------------------------------------------

                if (
                    !request ||
                    !request.auth
                ) {

                    console.error(
                        "No authenticated Firebase user."
                    );

                    throw new HttpsError(
                        "unauthenticated",
                        "You must be logged in first."
                    );

                }


                const uid =
                    request.auth.uid;


                const email =
                    normalizeEmail(
                        request.auth.token.email
                    );


                console.log(
                    "UID:",
                    uid
                );

                console.log(
                    "Email:",
                    email
                );


                // ------------------------------------------
                // AUTHORIZED EMAIL CHECK
                // ------------------------------------------

                if (
                    email !==
                    BOOTSTRAP_ADMIN_EMAIL
                ) {

                    console.error(
                        "Unauthorized bootstrap attempt:",
                        email
                    );

                    throw new HttpsError(
                        "permission-denied",
                        "This account is not authorized for initial administrator setup."
                    );

                }


                // ------------------------------------------
                // VERIFY AUTH USER
                // ------------------------------------------

                let userRecord;

                try {

                    userRecord =
                        await auth.getUser(
                            uid
                        );

                } catch (error) {

                    console.error(
                        "Auth user lookup failed:",
                        error
                    );

                    throw new HttpsError(
                        "internal",
                        "Unable to retrieve your Firebase Authentication account."
                    );

                }


                // ------------------------------------------
                // SET ADMIN CLAIM
                // ------------------------------------------

                console.log(
                    "Setting admin custom claims..."
                );


                await auth.setCustomUserClaims(
                    uid,
                    {
                        admin:
                            true,

                        role:
                            "ADMIN",

                        memberId:
                            null
                    }
                );


                console.log(
                    "Admin custom claims successfully set."
                );


                // ------------------------------------------
                // USERS DOCUMENT
                // ------------------------------------------

                console.log(
                    "Creating/updating users document..."
                );


                await db
                    .collection("users")
                    .doc(uid)
                    .set(
                        {
                            uid:
                                uid,

                            email:
                                email,

                            displayName:
                                userRecord.displayName ||
                                "NIGHTFALL DEVILS Administrator",

                            role:
                                "ADMIN",

                            admin:
                                true,

                            memberId:
                                null,

                            active:
                                true,

                            updatedAt:
                                FieldValue.serverTimestamp()
                        },
                        {
                            merge:
                                true
                        }
                    );


                console.log(
                    "Users document completed."
                );


                // ------------------------------------------
                // CHECK OLD MEMBER RECORD
                // ------------------------------------------

                console.log(
                    "Checking old member records..."
                );


                const memberSnapshot =
                    await db
                        .collection("members")
                        .where(
                            "email",
                            "==",
                            email
                        )
                        .limit(1)
                        .get();


                if (
                    !memberSnapshot.empty
                ) {

                    const memberDoc =
                        memberSnapshot.docs[0];


                    console.log(
                        "Existing member found:",
                        memberDoc.id
                    );


                    await auth.setCustomUserClaims(
                        uid,
                        {
                            admin:
                                true,

                            role:
                                "ADMIN",

                            memberId:
                                memberDoc.id
                        }
                    );


                    await memberDoc.ref.update(
                        {
                            uid:
                                uid,

                            authEmail:
                                email,

                            authStatus:
                                "active",

                            role:
                                "ADMIN",

                            active:
                                true,

                            status:
                                "active",

                            authLinkedAt:
                                FieldValue.serverTimestamp(),

                            updatedAt:
                                FieldValue.serverTimestamp()
                        }
                    );


                    await db
                        .collection("users")
                        .doc(uid)
                        .set(
                            {
                                memberId:
                                    memberDoc.id,

                                updatedAt:
                                    FieldValue.serverTimestamp()
                            },
                            {
                                merge:
                                    true
                            }
                        );


                    console.log(
                        "Old member record linked."
                    );

                } else {

                    console.log(
                        "No old member record found."
                    );

                }


                // ------------------------------------------
                // SUCCESS
                // ------------------------------------------

                console.log(
                    "===================================="
                );

                console.log(
                    "BOOTSTRAP ADMIN SUCCESS"
                );

                console.log(
                    "===================================="
                );


                return {

                    success:
                        true,

                    uid:
                        uid,

                    email:
                        email,

                    role:
                        "ADMIN",

                    admin:
                        true,

                    message:
                        "Administrator permission successfully granted."
                };


            } catch (error) {

                console.error(
                    "===================================="
                );

                console.error(
                    "BOOTSTRAP ADMIN ERROR"
                );

                console.error(
                    error
                );

                console.error(
                    "===================================="
                );


                if (
                    error instanceof HttpsError
                ) {

                    throw error;

                }


                throw new HttpsError(
                    "internal",
                    error.message ||
                    "An unexpected error occurred during administrator setup."
                );

            }

        }
    );


// ======================================================
// 3. LINK OLD MEMBER ACCOUNT
//
// Used by admin/recovery.html
//
// Does NOT delete old member record.
// Adds UID/Auth information to the existing record.
// ======================================================

exports.linkOldMemberAccount =
    onCall(
        async (request) => {

            try {

                // ------------------------------------------
                // ADMIN CHECK
                // ------------------------------------------

                if (!callerIsAdmin(request)) {

                    throw new HttpsError(
                        "permission-denied",
                        "Administrator permission is required."
                    );

                }


                const data =
                    request.data || {};


                const memberId =
                    String(
                        data.memberId || ""
                    ).trim();

                const email =
                    normalizeEmail(
                        data.email
                    );

                const password =
                    String(
                        data.password || ""
                    );


                // ------------------------------------------
                // VALIDATION
                // ------------------------------------------

                if (!memberId) {

                    throw new HttpsError(
                        "invalid-argument",
                        "Member ID is required."
                    );

                }


                if (!email) {

                    throw new HttpsError(
                        "invalid-argument",
                        "Email is required."
                    );

                }


                if (password.length < 6) {

                    throw new HttpsError(
                        "invalid-argument",
                        "Password must contain at least 6 characters."
                    );

                }


                // ------------------------------------------
                // GET EXISTING MEMBER
                // ------------------------------------------

                const memberRef =
                    db
                        .collection("members")
                        .doc(memberId);


                const memberSnapshot =
                    await memberRef.get();


                if (
                    !memberSnapshot.exists
                ) {

                    throw new HttpsError(
                        "not-found",
                        "The selected member record does not exist."
                    );

                }


                const member =
                    memberSnapshot.data();


                // ------------------------------------------
                // DO NOT REPLACE LINKED ACCOUNT
                // ------------------------------------------

                if (
                    member.uid
                ) {

                    throw new HttpsError(
                        "already-exists",
                        "This member record is already linked to a Firebase account."
                    );

                }


                // ------------------------------------------
                // FIND EXISTING AUTH ACCOUNT
                // ------------------------------------------

                let userRecord = null;


                try {

                    userRecord =
                        await auth.getUserByEmail(
                            email
                        );

                } catch (error) {

                    if (
                        error.code !==
                        "auth/user-not-found"
                    ) {

                        throw error;

                    }

                }


                // ------------------------------------------
                // CREATE AUTH USER
                // ------------------------------------------

                if (!userRecord) {

                    userRecord =
                        await auth.createUser(
                            {
                                email:
                                    email,

                                password:
                                    password,

                                emailVerified:
                                    false,

                                disabled:
                                    shouldDisableAuth(
                                        member.status
                                    ),

                                displayName:
                                    member.displayName ||
                                    member.tiktokUsername ||
                                    "NIGHTFALL DEVILS Member"
                            }
                        );

                } else {

                    await auth.updateUser(
                        userRecord.uid,
                        {
                            email:
                                email,

                            password:
                                password,

                            displayName:
                                member.displayName ||
                                member.tiktokUsername ||
                                "NIGHTFALL DEVILS Member",

                            disabled:
                                shouldDisableAuth(
                                    member.status
                                )
                        }
                    );

                }


                // ------------------------------------------
                // ROLE
                // ------------------------------------------

                const role =
                    normalizeRole(
                        member.role || "Member"
                    );


                const admin =
                    isAdminRole(
                        role
                    );


                // ------------------------------------------
                // CLAIMS
                // ------------------------------------------

                await auth.setCustomUserClaims(
                    userRecord.uid,
                    {
                        role:
                            role,

                        admin:
                            admin,

                        memberId:
                            memberId
                    }
                );


                // ------------------------------------------
                // UPDATE ORIGINAL MEMBER RECORD
                // ------------------------------------------

                await memberRef.update(
                    {
                        uid:
                            userRecord.uid,

                        email:
                            email,

                        authEmail:
                            email,

                        authStatus:
                            shouldDisableAuth(
                                member.status
                            )
                                ? "disabled"
                                : "active",

                        authLinkedAt:
                            FieldValue.serverTimestamp(),

                        updatedAt:
                            FieldValue.serverTimestamp()
                    }
                );


                // ------------------------------------------
                // USERS DOCUMENT
                // ------------------------------------------

                await db
                    .collection("users")
                    .doc(userRecord.uid)
                    .set(
                        {
                            uid:
                                userRecord.uid,

                            email:
                                email,

                            displayName:
                                member.displayName ||
                                member.tiktokUsername ||
                                "NIGHTFALL DEVILS Member",

                            role:
                                role,

                            admin:
                                admin,

                            memberId:
                                memberId,

                            active:
                                !shouldDisableAuth(
                                    member.status
                                ),

                            photoURL:
                                member.photoURL ||
                                "",

                            updatedAt:
                                FieldValue.serverTimestamp()
                        },
                        {
                            merge:
                                true
                        }
                    );


                // ------------------------------------------
                // SUCCESS
                // ------------------------------------------

                return {

                    success:
                        true,

                    uid:
                        userRecord.uid,

                    memberId:
                        memberId,

                    email:
                        email,

                    role:
                        role,

                    admin:
                        admin,

                    message:
                        "Old member account successfully linked."
                };


            } catch (error) {

                console.error(
                    "linkOldMemberAccount ERROR:",
                    error
                );


                if (
                    error instanceof HttpsError
                ) {

                    throw error;

                }


                if (
                    error.code ===
                    "auth/email-already-exists"
                ) {

                    throw new HttpsError(
                        "already-exists",
                        "This email is already registered."
                    );

                }


                throw new HttpsError(
                    "internal",
                    error.message ||
                    "Unable to link old member account."
                );

            }

        }
    );


// ======================================================
// 4. OLD MEMBER AUTH TRIGGER
//
// Keeps compatibility with old records that are manually
// added to members collection.
// ======================================================

exports.createMemberAuthAccount =
    onDocumentCreated(
        "members/{memberId}",
        async (event) => {

            const snapshot =
                event.data;


            if (!snapshot) {

                return;

            }


            const member =
                snapshot.data();


            const memberId =
                event.params.memberId;


            // ------------------------------------------
            // ALREADY LINKED
            // ------------------------------------------

            if (member.uid) {

                console.log(
                    `Member ${memberId} already has UID.`
                );

                return;

            }


            const email =
                normalizeEmail(
                    member.email
                );


            // ------------------------------------------
            // NO EMAIL
            // ------------------------------------------

            if (!email) {

                console.log(
                    `Member ${memberId} has no email.`
                );


                await snapshot.ref.update(
                    {
                        authStatus:
                            "email_required",

                        authError:
                            "Member email is required before creating Firebase Authentication account.",

                        updatedAt:
                            FieldValue.serverTimestamp()
                    }
                );


                return;

            }


            try {

                let userRecord;


                // ------------------------------------------
                // FIND OR CREATE USER
                // ------------------------------------------

                try {

                    userRecord =
                        await auth.getUserByEmail(
                            email
                        );

                } catch (error) {

                    if (
                        error.code ===
                        "auth/user-not-found"
                    ) {

                        /*
                         * IMPORTANT:
                         *
                         * Old records created through this
                         * trigger do not have a password.
                         *
                         * The user must be linked/recovered
                         * through linkOldMemberAccount.
                         */

                        console.log(
                            `No Auth account exists for ${email}. Password-based account creation should be done through admin recovery.`
                        );


                        await snapshot.ref.update(
                            {
                                authStatus:
                                    "password_required",

                                authError:
                                    "Use Admin Recovery to create the member login password.",

                                updatedAt:
                                    FieldValue.serverTimestamp()
                            }
                        );


                        return;

                    }


                    throw error;

                }


                // ------------------------------------------
                // ROLE
                // ------------------------------------------

                const role =
                    normalizeRole(
                        member.role || "Member"
                    );


                const admin =
                    isAdminRole(
                        role
                    );


                // ------------------------------------------
                // CLAIMS
                // ------------------------------------------

                await auth.setCustomUserClaims(
                    userRecord.uid,
                    {
                        role:
                            role,

                        admin:
                            admin,

                        memberId:
                            memberId
                    }
                );


                // ------------------------------------------
                // UPDATE MEMBER
                // ------------------------------------------

                await snapshot.ref.update(
                    {
                        uid:
                            userRecord.uid,

                        authStatus:
                            "created",

                        authEmail:
                            email,

                        authCreatedAt:
                            FieldValue.serverTimestamp(),

                        updatedAt:
                            FieldValue.serverTimestamp()
                    }
                );


                // ------------------------------------------
                // USERS DOCUMENT
                // ------------------------------------------

                await db
                    .collection("users")
                    .doc(userRecord.uid)
                    .set(
                        {
                            uid:
                                userRecord.uid,

                            email:
                                email,

                            displayName:
                                member.displayName ||
                                member.tiktokUsername ||
                                "NIGHTFALL DEVILS Member",

                            role:
                                role,

                            admin:
                                admin,

                            memberId:
                                memberId,

                            active:
                                member.active !== false,

                            photoURL:
                                member.photoURL ||
                                "",

                            updatedAt:
                                FieldValue.serverTimestamp()
                        },
                        {
                            merge:
                                true
                        }
                    );


                console.log(
                    `Existing Auth account linked for ${email}`
                );


            } catch (error) {

                console.error(
                    `Failed creating/linking Auth account for ${memberId}:`,
                    error
                );


                await snapshot.ref.update(
                    {
                        authStatus:
                            "error",

                        authError:
                            error.message ||
                            "Unknown Firebase Authentication error.",

                        updatedAt:
                            FieldValue.serverTimestamp()
                    }
                );

            }

        }
    );


// ======================================================
// 5. UPDATE MEMBER AUTH ACCOUNT
//
// Synchronizes:
// role
// status
// email
// displayName
// photoURL
// users/{uid}
// Firebase Auth
// ======================================================

exports.updateMemberAuthAccount =
    onDocumentUpdated(
        "members/{memberId}",
        async (event) => {

            const before =
                event.data.before.data();


            const after =
                event.data.after.data();


            const memberId =
                event.params.memberId;


            // ------------------------------------------
            // NO UID
            // ------------------------------------------

            if (!after.uid) {

                return;

            }


            // ------------------------------------------
            // CHECK CHANGES
            // ------------------------------------------

            const roleChanged =
                before.role !==
                after.role;


            const statusChanged =
                before.status !==
                after.status;


            const activeChanged =
                before.active !==
                after.active;


            const emailChanged =
                before.email !==
                after.email;


            const nameChanged =
                before.displayName !==
                after.displayName;


            const usernameChanged =
                before.tiktokUsername !==
                after.tiktokUsername;


            const photoChanged =
                before.photoURL !==
                after.photoURL;


            if (
                !roleChanged &&
                !statusChanged &&
                !activeChanged &&
                !emailChanged &&
                !nameChanged &&
                !usernameChanged &&
                !photoChanged
            ) {

                return;

            }


            try {

                // ------------------------------------------
                // GET AUTH USER
                // ------------------------------------------

                const userRecord =
                    await auth.getUser(
                        after.uid
                    );


                // ------------------------------------------
                // ROLE
                // ------------------------------------------

                const role =
                    normalizeRole(
                        after.role || "Member"
                    );


                const admin =
                    isAdminRole(
                        role
                    );


                // ------------------------------------------
                // STATUS
                // ------------------------------------------

                const status =
                    String(
                        after.status ||
                        (
                            after.active === false
                                ? "inactive"
                                : "active"
                        )
                    )
                    .trim()
                    .toLowerCase();


                const shouldDisable =
                    (
                        status ===
                        "rejected"
                    ) ||
                    (
                        status ===
                        "inactive"
                    ) ||
                    (
                        status ===
                        "suspended"
                    ) ||
                    (
                        status ===
                        "disabled"
                    ) ||
                    after.active === false;


                // ------------------------------------------
                // AUTH UPDATE
                // ------------------------------------------

                const updateData = {

                    displayName:
                        after.displayName ||
                        after.tiktokUsername ||
                        userRecord.displayName ||
                        "NIGHTFALL DEVILS Member",

                    disabled:
                        shouldDisable

                };


                const newEmail =
                    normalizeEmail(
                        after.email
                    );


                if (
                    newEmail &&
                    newEmail !==
                    normalizeEmail(
                        userRecord.email
                    )
                ) {

                    updateData.email =
                        newEmail;

                }


                if (
                    after.photoURL !==
                    undefined
                ) {

                    updateData.photoURL =
                        String(
                            after.photoURL || ""
                        );

                }


                await auth.updateUser(
                    after.uid,
                    updateData
                );


                // ------------------------------------------
                // UPDATE CUSTOM CLAIMS
                // ------------------------------------------

                await auth.setCustomUserClaims(
                    after.uid,
                    {
                        role:
                            role,

                        admin:
                            admin,

                        memberId:
                            memberId
                    }
                );


                // ------------------------------------------
                // UPDATE USERS DOCUMENT
                // ------------------------------------------

                await db
                    .collection("users")
                    .doc(after.uid)
                    .set(
                        {
                            uid:
                                after.uid,

                            email:
                                newEmail ||
                                userRecord.email ||
                                "",

                            displayName:
                                after.displayName ||
                                after.tiktokUsername ||
                                "NIGHTFALL DEVILS Member",

                            role:
                                role,

                            admin:
                                admin,

                            memberId:
                                memberId,

                            active:
                                !shouldDisable,

                            photoURL:
                                after.photoURL ||
                                "",

                            updatedAt:
                                FieldValue.serverTimestamp()
                        },
                        {
                            merge:
                                true
                        }
                    );


                // ------------------------------------------
                // UPDATE MEMBER AUTH STATUS
                // ------------------------------------------

                await event.data.after.ref.update(
                    {
                        authStatus:
                            shouldDisable
                                ? "disabled"
                                : "active",

                        authEmail:
                            newEmail ||
                            userRecord.email ||
                            "",

                        updatedAt:
                            FieldValue.serverTimestamp()
                    }
                );


                console.log(
                    `Auth account updated for member ${memberId}`
                );


            } catch (error) {

                console.error(
                    `Failed updating Auth account for ${memberId}:`,
                    error
                );


                /*
                 * Avoid endless recursive trigger:
                 *
                 * Only update authStatus/authError if needed.
                 */

                try {

                    await event.data.after.ref.update(
                        {
                            authStatus:
                                "error",

                            authError:
                                error.message ||
                                "Unknown Firebase Authentication error.",

                            updatedAt:
                                FieldValue.serverTimestamp()
                        }
                    );

                } catch (
                    updateError
                ) {

                    console.error(
                        "Unable to update member error status:",
                        updateError
                    );

                }

            }

        }
    );
