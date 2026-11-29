const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const { ledgerTypes, ledgerOpeningSchema } = require("../utils/ledgerFields");

const UserSchema = new mongoose.Schema(
{
    fullName: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    profileImageUrl: { type: String, default: null },
    legacyLedger: new mongoose.Schema({
        name: { type: String, required: true, trim: true },
        type: { type: String, enum: ledgerTypes, required: true },
        opening: ledgerOpeningSchema,
    }, { _id: false }),
},
{ timestamps: true }
);

// Hash password before saving
UserSchema.pre("save", async function () {
    if (!this.isModified("password")) return;
    this.password = await bcrypt.hash(this.password, 10);
});


// Compare passwords
UserSchema.methods.comparePassword = async function (candidatePassword) {
    return await bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model("User", UserSchema);
